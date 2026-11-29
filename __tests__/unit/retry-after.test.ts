import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { parseRetryAfterMs, retryAfterMsFromHeaders } from '../../src/lib/utils/retry-after.js';
import { RateLimiter } from '../../src/lib/managers/rate-limiter.js';
import { createErrorFromProblem } from '../../src/lib/errors/factory.js';
import { RateLimitedError } from '../../src/lib/errors/acme-server-errors.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');

describe('parseRetryAfterMs', () => {
  it.each([
    ['120', 120_000],
    [' 7 ', 7_000],
    ['0', 0],
    [30, 30_000],
    [['60', '120'], 60_000],
    ['Sun, 29 Nov 2026 12:01:30 GMT', 90_000],
    ['Sun, 29 Nov 2026 11:00:00 GMT', 0],
  ])('%j -> %d ms', (value, ms) => {
    expect(parseRetryAfterMs(value, NOW)).toBe(ms);
  });

  it.each([undefined, '', 'soon', '12abc', -5, {}])('%j -> null', (value) => {
    expect(parseRetryAfterMs(value, NOW)).toBeNull();
  });

  it('finds the header in any case', () => {
    expect(retryAfterMsFromHeaders({ 'Retry-After': '3' }, NOW)).toBe(3_000);
    expect(retryAfterMsFromHeaders({ other: '3' }, NOW)).toBeNull();
    expect(retryAfterMsFromHeaders(undefined, NOW)).toBeNull();
  });
});

describe('createErrorFromProblem with headers', () => {
  const problem = {
    type: 'urn:ietf:params:acme:error:rateLimited',
    detail: 'slow down',
    status: 429,
  };

  it('takes RateLimitedError.retryAfter from the Retry-After header', () => {
    const before = Date.now();
    const err = createErrorFromProblem(problem, { 'retry-after': '30' }) as RateLimitedError;
    expect(err).toBeInstanceOf(RateLimitedError);
    expect(err.retryAfter!.getTime()).toBeGreaterThanOrEqual(before + 30_000);
    expect(err.getRetryAfterSeconds()).toBe(30);
  });

  it('prefers the header over a retryAfter body field', () => {
    const err = createErrorFromProblem(
      { ...problem, retryAfter: '2000-01-01T00:00:00Z' },
      { 'retry-after': '10' },
    ) as RateLimitedError;
    expect(err.getRetryAfterSeconds()).toBe(10);
  });

  it('falls back to the body field without a header', () => {
    const err = createErrorFromProblem({
      ...problem,
      retryAfter: '2000-01-01T00:00:00Z',
    }) as RateLimitedError;
    expect(err.retryAfter?.toISOString()).toBe('2000-01-01T00:00:00.000Z');
  });
});

describe('RateLimiter timing (fake timers)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('gives every concurrent acquire its own slot, spaced by the minimum interval', async () => {
    jest.useFakeTimers({ now: NOW });
    const rl = new RateLimiter();
    const acquiredAt: number[] = [];
    const all = Promise.all(
      [1, 2, 3].map(() => rl.acquire('/acme/new-nonce').then(() => acquiredAt.push(Date.now()))),
    );
    await jest.advanceTimersByTimeAsync(1_000);
    await all;

    expect(acquiredAt).toHaveLength(3);
    expect(acquiredAt[1]! - acquiredAt[0]!).toBeGreaterThanOrEqual(100);
    expect(acquiredAt[2]! - acquiredAt[1]!).toBeGreaterThanOrEqual(100);
    rl.clear();
  });

  it('waits for the Retry-After of a 503 before the next attempt', async () => {
    jest.useFakeTimers({ now: NOW });
    const rl = new RateLimiter({ maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 });
    const callTimes: number[] = [];
    const fn = jest.fn(async () => {
      callTimes.push(Date.now());
      if (callTimes.length === 1) {
        const err: any = new Error('newNonce failed: HTTP 503');
        err.status = 503;
        err.headers = { 'retry-after': new Date(NOW + 3_000).toUTCString() };
        throw err;
      }
      return 'ok';
    });

    const result = rl.executeWithRetry(fn, '/acme/new-nonce');
    await jest.advanceTimersByTimeAsync(5_000);

    await expect(result).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(callTimes[1]! - callTimes[0]!).toBeGreaterThanOrEqual(3_000);
    rl.clear();
  });
});

describe('core: 429 while polling an order', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('throws RateLimitedError carrying the Retry-After header on a later poll', async () => {
    jest.useFakeTimers({ now: NOW });
    const responses = [
      { statusCode: 200, headers: {}, body: { status: 'processing' } },
      {
        statusCode: 429,
        headers: { 'retry-after': '45', 'content-type': 'application/problem+json' },
        body: { type: 'urn:ietf:params:acme:error:rateLimited', detail: 'too fast', status: 429 },
      },
    ];
    const signer = { signedPost: jest.fn(async () => responses.shift()) } as any;
    const manager = new AcmeOrderManager(signer);

    const settled = manager
      .waitOrder({ status: 'pending', url: 'https://acme.test/order/1' } as any, ['valid'])
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    await jest.advanceTimersByTimeAsync(10_000);
    const err = (await settled) as RateLimitedError;

    expect(signer.signedPost).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(RateLimitedError);
    expect(err.retryAfter!.getTime()).toBe(Date.now() + 45_000);
  });
});
