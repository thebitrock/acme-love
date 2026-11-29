import { describe, it, expect, jest } from '@jest/globals';
import { AcmeChallengeSolver } from '../../src/lib/core/acme-challenge-solver.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import type { AcmeOrder } from '../../src/lib/types/order.js';
import { OrderError } from '../../src/lib/errors/acme-operation-errors.js';

const TOKEN = 'evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA';
const DOMAINS = ['a.test', 'b.test'];

function order(): AcmeOrder {
  return {
    status: 'pending',
    url: 'https://acme.test/order/1',
    identifiers: DOMAINS.map((value) => ({ type: 'dns', value })),
    authorizations: DOMAINS.map((d) => `https://acme.test/authz/${d}`),
    finalize: 'https://acme.test/finalize/1',
  } as AcmeOrder;
}

/**
 * Fake ACME server behind signedPost: authorizations are pending, a
 * challenge POST answers 200, and the order is `orderStatus` on every poll.
 */
function fakeSigner(log: string[], orderStatus = 'ready'): AcmeRequestSigner {
  return {
    keyAuthorization: async (token: string) => `${token}.thumb`,
    signedPost: jest.fn(async (url: string, payload: unknown) => {
      const domain = url.split('/').pop() ?? '';
      if (url.includes('/authz/')) {
        return {
          statusCode: 200,
          headers: {},
          body: {
            identifier: { type: 'dns', value: domain },
            status: 'pending',
            challenges: [
              {
                type: 'dns-01',
                status: 'pending',
                url: `https://acme.test/chall/${domain}`,
                token: TOKEN,
              },
            ],
          },
        };
      }
      if (url.includes('/chall/')) {
        log.push(`respond ${domain}`);
        return { statusCode: 200, headers: {}, body: { status: 'processing' } };
      }
      if (url.includes('/order/') && payload === null) {
        log.push('poll');
        return { statusCode: 200, headers: {}, body: { status: orderStatus } };
      }
      throw new Error(`unexpected ${url}`);
    }),
  } as unknown as AcmeRequestSigner;
}

function solverWith(signer: AcmeRequestSigner): AcmeChallengeSolver {
  return new AcmeChallengeSolver(signer, new AcmeOrderManager(signer));
}

const name = (target: string): string => target.replace('_acme-challenge.', '');

describe('solveDns01 options (#80)', () => {
  it('default: set → wait → respond per authorization', async () => {
    const log: string[] = [];
    await solverWith(fakeSigner(log)).solveDns01(order(), {
      setDns: async (p) => void log.push(`set ${name(p.target)}`),
      waitFor: async (p) => void log.push(`wait ${name(p.target)}`),
      poll: { intervalMs: 1 },
    });
    expect(log).toEqual([
      'set a.test',
      'wait a.test',
      'respond a.test',
      'set b.test',
      'wait b.test',
      'respond b.test',
      'poll',
    ]);
  });

  it('setAllFirst: publishes every record before waiting and responding', async () => {
    const log: string[] = [];
    await solverWith(fakeSigner(log)).solveDns01(order(), {
      setDns: async (p) => void log.push(`set ${name(p.target)}`),
      waitFor: async (p) => void log.push(`wait ${name(p.target)}`),
      setAllFirst: true,
      poll: { intervalMs: 1 },
    });
    expect(log).toEqual([
      'set a.test',
      'set b.test',
      'wait a.test',
      'wait b.test',
      'respond a.test',
      'respond b.test',
      'poll',
    ]);
  });

  it('cleanup runs for every published record after the order is ready', async () => {
    const log: string[] = [];
    await solverWith(fakeSigner(log)).solveDns01(order(), {
      setDns: async () => {},
      waitFor: async () => {},
      cleanup: async (p) => void log.push(`cleanup ${name(p.target)}`),
      poll: { intervalMs: 1 },
    });
    expect(log.slice(-3)).toEqual(['poll', 'cleanup a.test', 'cleanup b.test']);
  });

  it('cleanup also runs when the solve fails, and its own failure does not hide the error', async () => {
    const log: string[] = [];
    const cleanup = jest.fn(async () => {
      throw new Error('cleanup broke');
    });
    const error = await solverWith(fakeSigner(log, 'pending'))
      .solveDns01(order(), {
        setDns: async () => {},
        waitFor: async () => {},
        cleanup,
        poll: { intervalMs: 5, timeoutMs: 30 },
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OrderError);
    expect(cleanup).toHaveBeenCalledTimes(2);
  });

  it('cleanup is not called for records that were never published', async () => {
    const log: string[] = [];
    const cleanup = jest.fn(async () => {});
    await expect(
      solverWith(fakeSigner(log)).solveDns01(order(), {
        setDns: async () => {
          throw new Error('DNS API down');
        },
        waitFor: async () => {},
        cleanup,
      }),
    ).rejects.toThrow('DNS API down');
    expect(cleanup).not.toHaveBeenCalled();
  });
});

describe('waitOrder options (#80)', () => {
  it('intervalMs sets the poll delay and timeoutMs ends polling with OrderError.timeout', async () => {
    const log: string[] = [];
    const manager = new AcmeOrderManager(fakeSigner(log, 'processing'));
    const started = Date.now();
    const error = await manager
      .waitOrder({ ...order(), status: 'processing' }, ['valid'], {
        intervalMs: 10,
        timeoutMs: 100,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OrderError);
    expect(Date.now() - started).toBeLessThan(1_000);
    // ~10 polls in 100 ms, several request/poll cycles
    expect(log.filter((l) => l === 'poll').length).toBeGreaterThanOrEqual(3);
  });
});
