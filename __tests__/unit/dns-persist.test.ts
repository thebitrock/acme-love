import { describe, it, expect, jest } from '@jest/globals';
import { AcmeChallengeSolver } from '../../src/lib/core/acme-challenge-solver.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import type { AcmeAuthorization, AcmeChallenge, AcmeOrder } from '../../src/lib/types/order.js';

type AnyFn = (...args: any[]) => any;
const KID = 'https://ca.test/acct/7';

function solverFor(authzs: AcmeAuthorization[]) {
  const signer = {
    kid: KID,
    signedPost: jest
      .fn<AnyFn>()
      .mockResolvedValue({ statusCode: 200, body: { status: 'processing' } }),
    keyAuthorization: jest.fn<AnyFn>(),
  } as unknown as AcmeRequestSigner;
  const orders = {
    waitOrder: jest.fn<AnyFn>(async (o: AcmeOrder) => ({ ...o, status: 'ready' })),
  } as never;
  const solver = new AcmeChallengeSolver(signer, orders);
  const byUrl = new Map(authzs.map((a, i) => [`https://ca.test/authz/${i}`, a]));
  solver.getAuthorization = jest.fn<AnyFn>(async (url: string) => byUrl.get(url));
  const order = {
    status: 'pending',
    identifiers: authzs.map((a) => a.identifier),
    authorizations: [...byUrl.keys()],
    finalize: 'https://ca.test/finalize',
  } as AcmeOrder;
  return { solver, order, signer };
}

// No token: dns-persist-01 challenges carry none
const authz = (value: string, extra: Partial<AcmeChallenge>, wildcard = false) =>
  ({
    identifier: { type: 'dns', value },
    status: 'pending',
    ...(wildcard && { wildcard }),
    challenges: [
      {
        type: 'dns-persist-01',
        status: 'pending',
        url: `https://ca.test/ch/${value}`,
        ...('issuerDomainNames' in extra
          ? {}
          : { 'issuer-domain-names': ['pki.example', 'other.example'] }),
        ...extra,
      },
    ],
  }) as unknown as AcmeAuthorization;

describe('solveDnsPersist01 (draft-ietf-acme-dns-persist-01)', () => {
  it('reads issuerDomainNames when the CA uses the later field name', async () => {
    const { solver, order } = solverFor([
      authz('example.com', { issuerDomainNames: ['ca.example'] }),
    ]);
    const setDns = jest.fn<AnyFn>(async () => {});
    await solver.solveDnsPersist01(order, { setDns, waitFor: async () => {} });
    expect(setDns.mock.calls[0]?.[0].value).toBe(`ca.example; accounturi=${KID}`);
  });

  it('still requires a token for other challenge types', async () => {
    const { solver, order } = solverFor([
      {
        ...authz('example.com', {}),
        challenges: [{ type: 'dns-01', status: 'pending', url: 'https://ca.test/ch' }],
      } as never,
    ]);
    const setDns = jest.fn<AnyFn>(async () => {});
    await expect(solver.solveDns01(order, { setDns, waitFor: async () => {} })).rejects.toThrow(
      /token/,
    );
    expect(setDns).not.toHaveBeenCalled();
  });

  it('publishes the issuer and account record per authorization and answers with {}', async () => {
    const { solver, order, signer } = solverFor([
      authz('example.com', { accounturi: KID }),
      authz('example.com', {}, true), // Google Trust Services sends no accounturi
    ]);
    const setDns = jest.fn<AnyFn>(async () => {});
    await solver.solveDnsPersist01(order, {
      setDns,
      waitFor: async () => {},
      persistUntil: new Date('2027-01-01T00:00:00Z'),
    });
    expect(setDns.mock.calls.map(([p]) => [p.target, p.value])).toEqual([
      [
        '_validation-persist.example.com',
        `pki.example; accounturi=${KID}; persistUntil=1798761600`,
      ],
      [
        '_validation-persist.example.com',
        `pki.example; accounturi=${KID}; policy=wildcard; persistUntil=1798761600`,
      ],
    ]);
    expect(signer.keyAuthorization).not.toHaveBeenCalled();
    expect((signer.signedPost as jest.Mock).mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['https://ca.test/ch/example.com', {}],
      ['https://ca.test/ch/example.com', {}],
    ]);
  });

  it.each([
    ['an accounturi of another account', { accounturi: 'https://ca.test/acct/8' }, /this account/],
    ['no issuer names', { 'issuer-domain-names': [] }, /issuer-domain-names/],
    [
      'an issuer that is not a host name',
      { 'issuer-domain-names': ['a.example; policy=wildcard'] },
      /issuer/,
    ],
  ])('refuses a challenge with %s before publishing', async (_label, extra, message) => {
    const { solver, order } = solverFor([authz('example.com', extra as Partial<AcmeChallenge>)]);
    const setDns = jest.fn<AnyFn>(async () => {});
    await expect(
      solver.solveDnsPersist01(order, { setDns, waitFor: async () => {} }),
    ).rejects.toThrow(message);
    expect(setDns).not.toHaveBeenCalled();
  });
});
