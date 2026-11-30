import { describe, it, expect, jest } from '@jest/globals';
import { X509Certificate, createHash, createPrivateKey } from 'node:crypto';
import * as x509 from '@peculiar/x509';
import {
  ACME_IDENTIFIER_OID,
  ChallengeError,
  createTlsAlpn01Certificate,
} from '../../src/index.js';
import { AcmeChallengeSolver } from '../../src/lib/core/acme-challenge-solver.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import type { AcmeAuthorization, AcmeOrder } from '../../src/lib/types/order.js';

type AnyFn = (...args: any[]) => any;
const TOKEN = 'evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA';

function acmeExtension(pem: string): x509.Extension | undefined {
  return new x509.X509Certificate(pem).extensions.find((e) => e.type === ACME_IDENTIFIER_OID);
}

describe('createTlsAlpn01Certificate (RFC 8737 §3)', () => {
  it.each([
    [{ type: 'dns', value: 'a.test' }, 'DNS:a.test'],
    [{ type: 'ip', value: '192.0.2.1' }, 'IP Address:192.0.2.1'],
  ])('%p: one SAN, critical acmeIdentifier = SHA-256(keyAuth), matching key', async (id, san) => {
    const { certificate, privateKey } = await createTlsAlpn01Certificate(id, 'tok.thumb');
    const cert = new X509Certificate(certificate);
    expect(cert.subjectAltName).toBe(san);
    expect(cert.checkPrivateKey(createPrivateKey(privateKey))).toBe(true);
    const ext = acmeExtension(certificate);
    expect(ext?.critical).toBe(true);
    const digest = createHash('sha256').update('tok.thumb').digest();
    expect(Buffer.from(ext?.value as ArrayBuffer)).toEqual(
      Buffer.concat([Buffer.from([0x04, 0x20]), digest]),
    );
  });
});

function solverFor(authzs: AcmeAuthorization[]) {
  const signer = {
    signedPost: jest
      .fn<AnyFn>()
      .mockResolvedValue({ statusCode: 200, body: { status: 'processing' } }),
    keyAuthorization: jest.fn<AnyFn>(async (t: string) => `${t}.thumb`),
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
const authz = (type: string, value: string, challenge: string) =>
  ({
    identifier: { type, value },
    status: 'pending',
    challenges: [
      { type: challenge, status: 'pending', url: `https://ca.test/ch/${value}`, token: TOKEN },
    ],
  }) as AcmeAuthorization;

describe('solveTlsAlpn01 over several authorizations', () => {
  it('hands each authorization its own validation certificate and answers each challenge', async () => {
    const { solver, order, signer } = solverFor([
      authz('dns', 'a.test', 'tls-alpn-01'),
      authz('ip', '192.0.2.1', 'tls-alpn-01'),
    ]);
    const setTls = jest.fn<AnyFn>(async () => {});
    const cleanup = jest.fn<AnyFn>(async () => {});
    const ready = await solver.solveTlsAlpn01(order, { setTls, waitFor: async () => {}, cleanup });
    expect(ready.status).toBe('ready');
    const preps = setTls.mock.calls.map((c) => c[0]);
    expect(preps.map((p) => p.target)).toEqual(['a.test', '192.0.2.1']);
    expect(new X509Certificate(preps[1].additional.certificate).subjectAltName).toBe(
      'IP Address:192.0.2.1',
    );
    expect(preps[0].value).toBe(`${TOKEN}.thumb`);
    expect((signer.signedPost as jest.Mock).mock.calls.map((c) => c[0])).toEqual([
      'https://ca.test/ch/a.test',
      'https://ca.test/ch/192.0.2.1',
    ]);
    expect(cleanup).toHaveBeenCalledTimes(2);
  });
});

describe('solveChallenge for a type the library does not know', () => {
  it('publishes what prepareChallenge returns for each authorization', async () => {
    const { solver, order } = solverFor([
      authz('dns', 'a.test', 'dns-persist-01'),
      authz('dns', 'b.test', 'dns-persist-01'),
    ]);
    const setChallenge = jest.fn<AnyFn>(async () => {});
    await solver.solveChallenge(order, {
      challengeType: 'dns-persist-01',
      prepareChallenge: async (a, keyAuth) => ({ target: a.identifier.value, value: keyAuth }),
      setChallenge,
      waitFor: async () => {},
    });
    expect(setChallenge.mock.calls.map((c) => c[0].target)).toEqual(['a.test', 'b.test']);
  });

  it('fails with ChallengeError when an authorization does not offer the type', async () => {
    const { solver, order } = solverFor([authz('dns', 'a.test', 'dns-01')]);
    await expect(
      solver.solveChallenge(order, {
        challengeType: 'dns-persist-01',
        prepareChallenge: async () => ({ target: '', value: '' }),
        setChallenge: async () => {},
        waitFor: async () => {},
      }),
    ).rejects.toBeInstanceOf(ChallengeError);
  });
});
