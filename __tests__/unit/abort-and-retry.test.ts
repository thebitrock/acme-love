import { asAccountUrl } from '../../src/lib/types/branded.js';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { MockAgent } from 'undici';
import { AcmeClient } from '../../src/lib/core/acme-client.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import { AcmeChallengeSolver } from '../../src/lib/core/acme-challenge-solver.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import type { AcmeOrder } from '../../src/lib/types/order.js';

const ORIGIN = 'https://acme.test';
const TOKEN = 'evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA';
const JSON_CT = { 'content-type': 'application/json' };
const DIRECTORY = {
  newNonce: `${ORIGIN}/new-nonce`,
  newAccount: `${ORIGIN}/new-account`,
  newOrder: `${ORIGIN}/new-order`,
};

const order = (status = 'pending'): AcmeOrder =>
  ({
    status,
    url: `${ORIGIN}/order/1`,
    identifiers: [{ type: 'dns', value: 'a.test' }],
    authorizations: [`${ORIGIN}/authz/a.test`],
    finalize: `${ORIGIN}/finalize/1`,
    certificate: `${ORIGIN}/cert/1`,
  }) as AcmeOrder;

type Reply = { statusCode: number; headers: Record<string, string>; body: unknown };

function signerReplying(replies: (url: string) => Reply): AcmeRequestSigner {
  return {
    keyAuthorization: async (token: string) => `${token}.thumb`,
    signedPost: jest.fn(async (url: string) => replies(url)),
  } as unknown as AcmeRequestSigner;
}

describe('AbortSignal (#72)', () => {
  it('waitOrder rejects with the abort reason while sleeping between polls', async () => {
    const signer = signerReplying(() => ({
      statusCode: 200,
      headers: {},
      body: { status: 'processing' },
    }));
    const controller = new AbortController();
    const waiting = new AcmeOrderManager(signer).waitOrder(order('processing'), ['valid'], {
      intervalMs: 60_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(new Error('cancelled by caller')), 10);
    const started = Date.now();
    await expect(waiting).rejects.toThrow('cancelled by caller');
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(signer.signedPost).not.toHaveBeenCalled();
  });

  it('solveDns01 stops before responding to the challenge and still cleans up', async () => {
    const signer = signerReplying((url) => ({
      statusCode: 200,
      headers: {},
      body: {
        identifier: { type: 'dns', value: 'a.test' },
        status: 'pending',
        challenges: [{ type: 'dns-01', status: 'pending', url: `${ORIGIN}/chall/a`, token: TOKEN }],
        url,
      },
    }));
    const controller = new AbortController();
    const cleanup = jest.fn(async () => {});
    const solver = new AcmeChallengeSolver(signer, new AcmeOrderManager(signer));
    await expect(
      solver.solveDns01(order(), {
        setDns: async () => {},
        waitFor: async () => controller.abort(new Error('stop')),
        cleanup,
        signal: controller.signal,
      }),
    ).rejects.toThrow('stop');
    const posted = (signer.signedPost as jest.Mock).mock.calls.map((c) => c[0]);
    expect(posted).not.toContain(`${ORIGIN}/chall/a`);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

describe('retries of idempotent requests (#72)', () => {
  let agent: MockAgent;

  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
  });
  afterEach(async () => {
    await agent.close();
  });

  it('retries the directory GET after 503 and network errors', async () => {
    const pool = agent.get(ORIGIN);
    pool
      .intercept({ path: '/dir', method: 'GET' })
      .reply(503, 'busy', { headers: { 'retry-after': '0' } });
    pool
      .intercept({ path: '/dir', method: 'GET' })
      .replyWithError(Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    pool
      .intercept({ path: '/dir', method: 'GET' })
      .reply(200, JSON.stringify(DIRECTORY), { headers: JSON_CT });
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    try {
      const pending = new AcmeClient(`${ORIGIN}/dir`, {
        http: { dispatcher: agent },
      }).getDirectory();
      await jest.advanceTimersByTimeAsync(10_000);
      expect((await pending).newOrder).toBe(DIRECTORY.newOrder);
    } finally {
      jest.useRealTimers();
    }
    agent.assertNoPendingInterceptors();
  });

  it('does not retry a 404 directory response', async () => {
    const pool = agent.get(ORIGIN);
    pool.intercept({ path: '/dir', method: 'GET' }).reply(404, 'no');
    await expect(
      new AcmeClient(`${ORIGIN}/dir`, { http: { dispatcher: agent } }).getDirectory(),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('retries the certificate download (POST-as-GET) after a 502, with a new signed request', async () => {
    let calls = 0;
    const signer = signerReplying(() =>
      ++calls === 1
        ? { statusCode: 502, headers: { 'retry-after': '0' }, body: 'bad gateway' }
        : { statusCode: 200, headers: {}, body: '-----BEGIN CERTIFICATE-----' },
    );
    const pem = await new AcmeOrderManager(signer).downloadCertificate(order('valid'));
    expect(pem).toContain('BEGIN CERTIFICATE');
    expect(signer.signedPost).toHaveBeenCalledTimes(2);
  });
});

describe('AbortSignal reaches requests in flight and retry waits (#147)', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
  });
  afterEach(async () => {
    await agent.close();
  });

  async function accountOn(retry?: { rateLimited: true }) {
    const { AcmeAccount } = await import('../../src/lib/core/acme-account.js');
    const { generateKeyPair } = await import('../../src/lib/crypto/csr.js');
    const pool = agent.get(ORIGIN);
    pool
      .intercept({ path: '/dir', method: 'GET' })
      .reply(200, DIRECTORY, { headers: JSON_CT })
      .persist();
    let n = 0;
    pool
      .intercept({ path: '/new-nonce', method: 'HEAD' })
      .reply(() => ({
        statusCode: 200,
        data: '',
        responseOptions: { headers: { 'replay-nonce': `n${n++}` } },
      }))
      .persist();
    const keys = await generateKeyPair({ kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' });
    const client = new AcmeClient(`${ORIGIN}/dir`, { http: { dispatcher: agent } });
    const account = new AcmeAccount(client, keys as any, {
      kid: asAccountUrl(`${ORIGIN}/acct/1`),
      ...(retry && { retry }),
    });
    return { pool, account };
  }

  it('aborts the second order poll while its request is in flight', async () => {
    const { pool, account } = await accountOn();
    const reply = (status: string) => ({
      statusCode: 200,
      data: { ...order(status), url: undefined },
      responseOptions: { headers: { ...JSON_CT, 'replay-nonce': 'p' } },
    });
    let polls = 0;
    pool.intercept({ path: '/order/1', method: 'POST' }).reply(() => {
      polls++;
      return reply('processing');
    });
    pool
      .intercept({ path: '/order/1', method: 'POST' })
      .reply(() => {
        polls++;
        return reply('valid');
      })
      .delay(60_000);
    const controller = new AbortController();
    const waiting = account.waitOrder(order('processing'), ['valid'], {
      intervalMs: 1,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(new Error('cancelled in flight')), 300);
    const started = Date.now();
    await expect(waiting).rejects.toThrow('cancelled in flight');
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(polls).toBe(2); // the abort hit the second request, not a sleep
  });

  it('aborts a rate-limit retry wait', async () => {
    const { pool, account } = await accountOn({ rateLimited: true });
    pool
      .intercept({ path: '/order/1', method: 'POST' })
      .reply(
        429,
        { type: 'urn:ietf:params:acme:error:rateLimited' },
        {
          headers: { ...JSON_CT, 'replay-nonce': 'r', 'retry-after': '30' },
        },
      )
      .persist();
    const controller = new AbortController();
    const waiting = account.waitOrder(order('processing'), ['valid'], {
      intervalMs: 1,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(new Error('cancelled while waiting')), 300);
    const started = Date.now();
    await expect(waiting).rejects.toThrow('cancelled while waiting');
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
