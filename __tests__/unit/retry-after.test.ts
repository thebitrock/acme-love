import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { parseRetryAfterMs, retryAfterMsFromHeaders } from '../../src/lib/utils/retry-after.js';
import { NonceManager } from '../../src/lib/managers/nonce-manager.js';
import { withRetry } from '../../src/lib/transport/retry.js';
import type { ParsedResponseData } from '../../src/lib/transport/http-client.js';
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

describe('withRetry (fake timers)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('retries only what shouldRetry accepts', async () => {
    const fn = jest.fn(async () => {
      throw Object.assign(new Error('HTTP 503'), { statusCode: 503 });
    });
    await expect(withRetry(fn, { shouldRetry: () => false })).rejects.toThrow('HTTP 503');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('NonceManager waits for the Retry-After of a 503 newNonce before the next attempt', async () => {
    jest.useFakeTimers({ now: NOW });
    const callTimes: number[] = [];
    const fetch = jest.fn(async (): Promise<ParsedResponseData> => {
      callTimes.push(Date.now());
      return callTimes.length === 1
        ? ({
            statusCode: 503,
            headers: { 'retry-after': new Date(NOW + 3_000).toUTCString() },
            body: undefined,
          } as unknown as ParsedResponseData)
        : ({
            statusCode: 200,
            headers: { 'replay-nonce': 'abc_123' },
            body: undefined,
          } as unknown as ParsedResponseData);
    });
    const nm = new NonceManager({
      newNonceUrl: 'https://acme.test/new-nonce',
      fetch,
      prefetchLowWater: 0,
    });

    const nonce = nm.get('acme.test');
    await jest.advanceTimersByTimeAsync(5_000);

    await expect(nonce).resolves.toBe('abc_123');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(callTimes[1]! - callTimes[0]!).toBeGreaterThanOrEqual(3_000);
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
