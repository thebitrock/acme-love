import { describe, it, expect, beforeAll } from '@jest/globals';
import { webcrypto } from 'node:crypto';
import * as x509 from '@peculiar/x509';
import { inspectCertificate, splitPemChain } from '../../src/index.js';
import { linkUrls } from '../../src/lib/utils/link-header.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import type { AcmeOrder } from '../../src/lib/types/order.js';

x509.cryptoProvider.set(webcrypto as any);
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const DAY = 86_400_000;
const keys = () => webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']) as Promise<any>;

async function cert(opts: {
  subject: string;
  issuer: string;
  signer: webcrypto.CryptoKeyPair;
  publicKey: webcrypto.CryptoKey;
  serial: string;
  extensions?: x509.Extension[];
}): Promise<string> {
  const c = await x509.X509CertificateGenerator.create({
    serialNumber: opts.serial,
    subject: opts.subject,
    issuer: opts.issuer,
    notBefore: new Date('2026-01-01T00:00:00Z'),
    notAfter: new Date(Date.parse('2026-01-01T00:00:00Z') + 90 * DAY),
    publicKey: opts.publicKey,
    signingKey: opts.signer.privateKey,
    signingAlgorithm: ALG,
    ...(opts.extensions && { extensions: opts.extensions }),
  });
  return c.toString('pem');
}

/** leaf + intermediate; the intermediate is issued by `root` */
async function chain(root: string): Promise<string> {
  const [rootKeys, intKeys, leafKeys] = await Promise.all([keys(), keys(), keys()]);
  const intermediate = await cert({
    subject: 'CN=Int',
    issuer: `CN=${root}`,
    signer: rootKeys,
    publicKey: intKeys.publicKey,
    serial: '02',
  });
  const leaf = await cert({
    subject: 'CN=a.test',
    issuer: 'CN=Int',
    signer: intKeys,
    publicKey: leafKeys.publicKey,
    serial: '8001',
    extensions: [
      new x509.SubjectAlternativeNameExtension([
        { type: 'dns', value: 'a.test' },
        { type: 'ip', value: '2001:db8::1' },
      ]),
      new x509.AuthorityKeyIdentifierExtension('0a0b0c'),
    ],
  });
  return `${leaf}\n${intermediate}\n`;
}

describe('linkUrls (RFC 8288)', () => {
  it('finds every rel="alternate" across values and entries, resolving relative URLs', () => {
    const headers = {
      link: [
        '<https://ca.test/dir>;rel="index", <https://ca.test/cert/1/1>; rel="alternate"',
        '</cert/1/2>;rel=alternate',
        '<https://ca.test/x>;rel="up alternate"',
      ],
    };
    expect(linkUrls(headers, 'alternate', 'https://ca.test/cert/1')).toEqual([
      'https://ca.test/cert/1/1',
      'https://ca.test/cert/1/2',
      'https://ca.test/x',
    ]);
  });
  it('returns nothing without a Link header or a matching relation', () => {
    expect(linkUrls({}, 'alternate', 'https://ca.test/')).toEqual([]);
    expect(
      linkUrls({ link: '<https://ca.test/dir>;rel="index"' }, 'alternate', 'https://ca.test/'),
    ).toEqual([]);
    expect(linkUrls({ link: 'garbage <unterminated' }, 'alternate', 'https://ca.test/')).toEqual(
      [],
    );
  });
});

describe('splitPemChain / inspectCertificate', () => {
  let pem: string;
  beforeAll(async () => {
    pem = await chain('Root X');
  });

  it('splits leaf first', () => {
    const certs = splitPemChain(pem);
    expect(certs).toHaveLength(2);
    expect(inspectCertificate(certs[0] as string).subject).toBe('CN=a.test');
    expect(inspectCertificate(certs[1] as string).issuerCommonName).toBe('Root X');
    expect(splitPemChain('no pem here')).toEqual([]);
  });

  it('reads names, serial, validity and the ARI id of the leaf', () => {
    expect(inspectCertificate(pem)).toEqual({
      subject: 'CN=a.test',
      issuer: 'CN=Int',
      issuerCommonName: 'Int',
      dnsNames: ['a.test'],
      ipAddresses: ['2001:db8::1'],
      serialNumber: '8001',
      notBefore: new Date('2026-01-01T00:00:00Z'),
      notAfter: new Date(Date.parse('2026-01-01T00:00:00Z') + 90 * DAY),
      certificateId: 'CgsM.AIAB',
    });
  });

  it('reads a SAN-only certificate with an empty subject', async () => {
    const k = await keys();
    const pem = await cert({
      subject: '',
      issuer: 'CN=Int',
      signer: k,
      publicKey: k.publicKey,
      serial: '03',
    });
    expect(inspectCertificate(pem)).toMatchObject({ subject: '', issuerCommonName: 'Int' });
  });

  it('omits certificateId when there is no Authority Key Identifier', () => {
    const intermediate = splitPemChain(pem)[1] as string;
    expect(inspectCertificate(intermediate)).not.toHaveProperty('certificateId');
  });
});

describe('downloadCertificate preferredChain / listChains (RFC 8555 §7.4.2)', () => {
  const URL0 = 'https://ca.test/cert/1';
  let chains: Record<string, string>;
  beforeAll(async () => {
    chains = {
      [URL0]: await chain('Root A'),
      [`${URL0}/1`]: await chain('Root B'),
      [`${URL0}/2`]: await chain('Root C'),
    };
  });

  function manager(requested: string[]): AcmeOrderManager {
    const signer = {
      signedPost: async (url: string) => {
        requested.push(url);
        return {
          statusCode: 200,
          headers:
            url === URL0
              ? { link: `<${URL0}/1>;rel="alternate", <${URL0}/2>;rel="alternate"` }
              : {},
          body: chains[url],
        };
      },
    } as unknown as AcmeRequestSigner;
    return new AcmeOrderManager(signer);
  }
  const order = { status: 'valid', certificate: URL0 } as AcmeOrder;

  it('returns the default chain without fetching alternates when no preference is set', async () => {
    const requested: string[] = [];
    expect(await manager(requested).downloadCertificate(order)).toBe(chains[URL0]);
    expect(requested).toEqual([URL0]);
  });

  it('walks the alternates until the root issuer matches', async () => {
    const requested: string[] = [];
    const pem = await manager(requested).downloadCertificate(order, { preferredChain: 'Root C' });
    expect(pem).toBe(chains[`${URL0}/2`]);
    expect(requested).toEqual([URL0, `${URL0}/1`, `${URL0}/2`]);
  });

  it('keeps the default when nothing matches, and when the default already matches', async () => {
    expect(await manager([]).downloadCertificate(order, { preferredChain: 'Nope' })).toBe(
      chains[URL0],
    );
    const requested: string[] = [];
    await manager(requested).downloadCertificate(order, { preferredChain: 'Root A' });
    expect(requested).toEqual([URL0]);
  });

  it('listChains returns the default then every alternate', async () => {
    expect(await manager([]).listChains(order)).toEqual([
      chains[URL0],
      chains[`${URL0}/1`],
      chains[`${URL0}/2`],
    ]);
  });
});
