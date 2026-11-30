import { describe, it, expect } from '@jest/globals';
import { InvalidProfileError, OrderError, createErrorFromProblem } from '../../src/index.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';

const DIR = {
  newNonce: 'https://ca.test/nonce',
  newAccount: 'https://ca.test/acct',
  newOrder: 'https://ca.test/order',
  revokeCert: 'https://ca.test/revoke',
  keyChange: 'https://ca.test/key',
};

function manager(meta: unknown, payloads: unknown[]): AcmeOrderManager {
  const signer = {
    getDirectory: async () => ({ ...DIR, ...(meta === undefined ? {} : { meta }) }),
    signedPost: async (_url: string, payload: unknown) => {
      payloads.push(payload);
      return {
        statusCode: 201,
        headers: { location: 'https://ca.test/order/1' },
        body: { status: 'pending', profile: (payload as { profile?: string }).profile },
      };
    },
  } as unknown as AcmeRequestSigner;
  return new AcmeOrderManager(signer);
}

const PROFILES = { profiles: { classic: 'https://ca.test/c', shortlived: 'https://ca.test/s' } };

describe('createOrder profile (draft-ietf-acme-profiles-03)', () => {
  it('sends an advertised profile and keeps the echoed value', async () => {
    const payloads: unknown[] = [];
    const order = await manager(PROFILES, payloads).createOrder(['a.test'], {
      profile: 'shortlived',
    });
    expect(payloads[0]).toEqual({
      identifiers: [{ type: 'dns', value: 'a.test' }],
      profile: 'shortlived',
    });
    expect(order.profile).toBe('shortlived');
  });

  it('rejects an unknown profile before sending, listing the available ones', async () => {
    const payloads: unknown[] = [];
    const err = await manager(PROFILES, payloads)
      .createOrder(['a.test'], { profile: 'tlsserver' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OrderError);
    expect((err as Error).message).toMatch(/classic, shortlived/);
    expect(payloads).toHaveLength(0);
  });

  it.each([undefined, {}])(
    'rejects any profile when the CA advertises none (meta %#)',
    async (meta) => {
      const payloads: unknown[] = [];
      await expect(
        manager(meta, payloads).createOrder(['a.test'], { profile: 'classic' }),
      ).rejects.toThrow(/advertises no profiles/);
      expect(payloads).toHaveLength(0);
    },
  );

  it('maps the invalidProfile problem to InvalidProfileError', () => {
    expect(
      createErrorFromProblem({ type: 'urn:ietf:params:acme:error:invalidProfile' }, {}, 400),
    ).toBeInstanceOf(InvalidProfileError);
  });
});
