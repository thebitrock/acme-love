import { asAccountUrl } from '../../src/lib/types/branded.js';
import { describe, it, expect, jest } from '@jest/globals';
import { accountWith } from './account-with.js';
import * as jose from 'jose';
import type { webcrypto } from 'crypto';
import {
  AcmeRequestSigner,
  type RateLimitRetryOptions,
} from '../../src/lib/core/acme-request-signer.js';
import { RateLimitedError } from '../../src/lib/errors/acme-server-errors.js';
import type { AcmeClient } from '../../src/lib/core/acme-client.js';
import type { NonceManager } from '../../src/lib/managers/nonce-manager.js';
import type { ParsedResponseData } from '../../src/lib/transport/http-client.js';

const limited = (headers: Record<string, string> = {}): ParsedResponseData =>
  ({
    statusCode: 429,
    headers: { 'content-type': 'application/problem+json', ...headers },
    body: { type: 'urn:ietf:params:acme:error:rateLimited', detail: 'slow down', status: 429 },
  }) as unknown as ParsedResponseData;

const created = (): ParsedResponseData =>
  ({
    statusCode: 201,
    headers: { location: 'https://acme.test/order/1' },
    body: {
      status: 'pending',
      identifiers: [],
      authorizations: [],
      finalize: 'https://acme.test/f',
    },
  }) as unknown as ParsedResponseData;

async function setup(responses: ParsedResponseData[]) {
  const keyPair = await jose.generateKeyPair('ES256');
  const keys = {
    privateKey: keyPair.privateKey as webcrypto.CryptoKey,
    publicKey: keyPair.publicKey as webcrypto.CryptoKey,
  };
  const callTimes: number[] = [];
  const post = jest.fn(async () => {
    callTimes.push(Date.now());
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    return next;
  });
  let n = 0;
  const client = {
    directoryUrl: 'https://acme.test/directory',
    getDirectory: jest.fn(async () => ({
      newNonce: 'https://acme.test/new-nonce',
      newAccount: 'https://acme.test/new-account',
      newOrder: 'https://acme.test/new-order',
      revokeCert: 'https://acme.test/revoke-cert',
    })),
    getHttp: jest.fn(() => ({ post, head: jest.fn() })),
    getDefaultNonceOptions: jest.fn(() => ({})),
  } as unknown as AcmeClient;
  const nonceManager = {
    withNonceRetry: jest.fn(async (_ns: string, fn: (nonce: string) => Promise<unknown>) =>
      fn(`nonce-${++n}`),
    ),
  } as unknown as NonceManager;
  const signer = (retry?: RateLimitRetryOptions) =>
    new AcmeRequestSigner(client, keys, {
      kid: asAccountUrl('https://acme.test/acct/1'),
      nonceManager,
      ...(retry && { retry }),
    });
  return { keys, post, callTimes, signer };
}

describe('opt-in rate-limit retry (RFC 8555 §6.6)', () => {
  it('is off by default: a 429 is returned at once', async () => {
    const { post, signer } = await setup([limited({ 'retry-after': '0' }), created()]);
    const res = await signer().signedPost('https://acme.test/new-order', { identifiers: [] });
    expect(res.statusCode).toBe(429);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('waits for Retry-After and re-signs with a fresh nonce', async () => {
    const { keys, post, callTimes, signer } = await setup([
      limited({ 'retry-after': '1' }),
      limited({ 'retry-after': '0' }),
      created(),
    ]);

    const pending = signer({ rateLimited: true }).signedPost('https://acme.test/new-order', {
      identifiers: [],
    });
    const res = await pending;

    expect(res.statusCode).toBe(201);
    expect(post).toHaveBeenCalledTimes(3);
    expect(callTimes[1]! - callTimes[0]!).toBeGreaterThanOrEqual(950);
    expect(callTimes[2]! - callTimes[1]!).toBeLessThan(950);
    const nonces = [];
    for (const call of post.mock.calls) {
      const { protectedHeader } = await jose.flattenedVerify(
        (call as unknown[])[1] as jose.FlattenedJWSInput,
        keys.publicKey,
      );
      nonces.push(protectedHeader?.nonce);
    }
    expect(nonces).toEqual(['nonce-1', 'nonce-2', 'nonce-3']);
  });

  it('does not wait when Retry-After exceeds maxWaitMs', async () => {
    const { post, signer } = await setup([limited({ 'retry-after': '3600' }), created()]);
    const res = await signer({ rateLimited: true, maxWaitMs: 10_000 }).signedPost(
      'https://acme.test/new-order',
      {},
    );
    expect(res.statusCode).toBe(429);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('returns the last 429 when retries run out', async () => {
    const { post, signer } = await setup([
      limited({ 'retry-after': '0' }),
      limited({ 'retry-after': '0' }),
      limited({ 'retry-after': '0' }),
    ]);
    const pending = signer({ rateLimited: true, maxRetries: 2 }).signedPost(
      'https://acme.test/new-order',
      {},
    );
    expect((await pending).statusCode).toBe(429);
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('AcmeAccount passes the option through; exhaustion still throws RateLimitedError', async () => {
    const ok = await setup([limited({ 'retry-after': '0' }), created()]);
    const failing = await setup([limited({ 'retry-after': '0' }), limited({ 'retry-after': '0' })]);
    const account = accountWith(
      {} as AcmeClient,
      ok.keys,
      {},
      {
        signer: ok.signer({ rateLimited: true }),
      },
    );
    const order = account.createOrder(['example.com']);
    await expect(order).resolves.toMatchObject({ url: 'https://acme.test/order/1' });

    const account2 = accountWith(
      {} as AcmeClient,
      failing.keys,
      {},
      {
        signer: failing.signer({ rateLimited: true, maxRetries: 1 }),
      },
    );
    const order2 = account2.createOrder(['example.com']).catch((e: unknown) => e);
    expect(await order2).toBeInstanceOf(RateLimitedError);
  });
});
