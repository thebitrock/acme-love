import { describe, it, expect, jest } from '@jest/globals';
import * as x509 from '@peculiar/x509';
import { OrderError, createAcmeCsr } from '../../src/index.js';
import { toAcmeIdentifier } from '../../src/lib/utils/identifiers.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import { AcmeChallengeSolver } from '../../src/lib/core/acme-challenge-solver.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import type { AcmeAuthorization, AcmeOrder } from '../../src/lib/types/order.js';

type AnyFn = (...args: any[]) => any;
const TOKEN = 'evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA';
const EC = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;

describe('toAcmeIdentifier (RFC 8738, IDN)', () => {
  it.each([
    ['192.0.2.1', { type: 'ip', value: '192.0.2.1' }],
    ['2001:DB8:0:0:0:0:0:1', { type: 'ip', value: '2001:db8::1' }],
    ['Example.COM', { type: 'dns', value: 'example.com' }],
    ['*.Пример.рф', { type: 'dns', value: '*.xn--e1afmkfd.xn--p1ai' }],
    [
      { type: 'dns', value: 'Kept.As.Is' },
      { type: 'dns', value: 'Kept.As.Is' },
    ],
  ])('%p → %p', (input, expected) => {
    expect(toAcmeIdentifier(input)).toEqual(expected);
  });

  it('rejects a string that is neither a name nor an address', () => {
    expect(() => toAcmeIdentifier('bad name')).toThrow(OrderError);
  });
});

describe('createOrder identifiers and validity (RFC 8555 §7.4)', () => {
  function manager(payloads: unknown[]): AcmeOrderManager {
    const signer = {
      getDirectory: async () => ({ newOrder: 'https://ca.test/order' }),
      signedPost: async (_url: string, payload: unknown) => {
        payloads.push(payload);
        return { statusCode: 201, headers: { location: 'https://ca.test/o/1' }, body: {} };
      },
    } as unknown as AcmeRequestSigner;
    return new AcmeOrderManager(signer);
  }

  it('sends ip and dns identifiers and RFC 3339 notBefore/notAfter', async () => {
    const payloads: unknown[] = [];
    await manager(payloads).createOrder(
      ['Bücher.example', '192.0.2.1', '::1', { type: 'dns', value: 'x.test' }],
      { notBefore: new Date('2027-01-01T00:00:00Z'), notAfter: '2027-01-08T00:00:00Z' },
    );
    expect(payloads[0]).toEqual({
      identifiers: [
        { type: 'dns', value: 'xn--bcher-kva.example' },
        { type: 'ip', value: '192.0.2.1' },
        { type: 'ip', value: '::1' },
        { type: 'dns', value: 'x.test' },
      ],
      notBefore: '2027-01-01T00:00:00.000Z',
      notAfter: '2027-01-08T00:00:00Z',
    });
  });

  it('sends nothing for an invalid name', async () => {
    const payloads: unknown[] = [];
    await expect(manager(payloads).createOrder(['ok.test', 'no way'])).rejects.toThrow(
      /Invalid identifier "no way"/,
    );
    expect(payloads).toHaveLength(0);
  });
});

describe('createAcmeCsr with IP addresses and IDN', () => {
  it('puts IPs in IP SANs, A-labels in DNS SANs, and no IP in the CN', async () => {
    const { pem } = await createAcmeCsr(['192.0.2.1', 'Bücher.example', '2001:db8::1'], EC);
    const csr = new x509.Pkcs10CertificateRequest(pem);
    const ext = csr.extensions.find((e) => e.type === '2.5.29.17');
    const san = new x509.SubjectAlternativeNameExtension(ext?.rawData as ArrayBuffer);
    expect(san.names.toJSON()).toEqual([
      { type: 'ip', value: '192.0.2.1' },
      { type: 'dns', value: 'xn--bcher-kva.example' },
      { type: 'ip', value: '2001:db8::1' },
    ]);
    expect(csr.subject).toBe('CN=xn--bcher-kva.example');
  });

  it('IP addresses only give a SAN-only CSR', async () => {
    const { pem } = await createAcmeCsr(['192.0.2.1'], EC);
    expect(new x509.Pkcs10CertificateRequest(pem).subject).toBe('');
  });
});

describe('challenge targets across several authorizations', () => {
  function solverFor(authzs: AcmeAuthorization[]) {
    const signer = {
      signedPost: jest
        .fn<AnyFn>()
        .mockResolvedValue({ statusCode: 200, body: { status: 'processing' } }),
      keyAuthorization: jest.fn<AnyFn>().mockResolvedValue('token.thumb'),
    } as unknown as AcmeRequestSigner;
    const orders = {
      waitOrder: jest
        .fn<AnyFn>()
        .mockImplementation(async (o: AcmeOrder) => ({ ...o, status: 'ready' })),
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
    return { solver, order };
  }
  const authz = (type: string, value: string, challenge: string, wildcard?: boolean) =>
    ({
      identifier: { type, value },
      status: 'pending',
      ...(wildcard && { wildcard }),
      challenges: [
        { type: challenge, status: 'pending', url: `https://ca.test/ch/${value}`, token: TOKEN },
      ],
    }) as AcmeAuthorization;

  it('DNS-01: wildcard and base name share one record name; a leaked "*." never reaches it', async () => {
    const { solver, order } = solverFor([
      authz('dns', 'example.com', 'dns-01', true),
      authz('dns', '*.example.com', 'dns-01'), // non-compliant CA echoing the wildcard
      authz('dns', 'example.com', 'dns-01'),
    ]);
    const setDns = jest.fn<AnyFn>(async () => {});
    await solver.solveDns01(order, { setDns, waitFor: async () => {} });
    expect(setDns.mock.calls.map((c) => c[0].target)).toEqual([
      '_acme-challenge.example.com',
      '_acme-challenge.example.com',
      '_acme-challenge.example.com',
    ]);
  });

  it('HTTP-01: an IPv6 literal is bracketed in the URL, IPv4 and DNS are not', async () => {
    const { solver, order } = solverFor([
      authz('ip', '2001:db8::1', 'http-01'),
      authz('ip', '192.0.2.1', 'http-01'),
      authz('dns', 'a.test', 'http-01'),
    ]);
    const setHttp = jest.fn<AnyFn>(async () => {});
    await solver.solveHttp01(order, { setHttp, waitFor: async () => {} });
    const urls = setHttp.mock.calls.map((c) => c[0].target as string);
    expect(urls).toEqual([
      `http://[2001:db8::1]/.well-known/acme-challenge/${TOKEN}`,
      `http://192.0.2.1/.well-known/acme-challenge/${TOKEN}`,
      `http://a.test/.well-known/acme-challenge/${TOKEN}`,
    ]);
    for (const u of urls) expect(() => new URL(u)).not.toThrow();
  });
});
