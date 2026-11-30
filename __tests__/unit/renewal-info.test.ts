import { AcmeHttpClient } from '../../src/lib/transport/http-client.js';
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { webcrypto } from 'node:crypto';
import * as x509 from '@peculiar/x509';
import {
  AcmeClient,
  AlreadyReplacedError,
  RenewalInfoError,
  certificateId,
  createErrorFromProblem,
  shouldRenew,
} from '../../src/index.js';
import { parseRenewalInfo } from '../../src/lib/core/renewal-info.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';

x509.cryptoProvider.set(webcrypto as any);
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
// RFC 9773 §4.1 example values
const RFC_AKI = '69885B6B87464041E1B37B847BA0AE2CDE01C8D4';
const RFC_ID = 'aYhba4dGQEHhs3uEe6CuLN4ByNQ.AIdlQyE';

async function makeCert(serialNumber: string, aki: string | null): Promise<string> {
  const keys = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber,
    name: 'CN=ari.test',
    notBefore: new Date('2026-01-01T00:00:00Z'),
    notAfter: new Date('2026-04-01T00:00:00Z'),
    keys: keys as any,
    signingAlgorithm: ALG,
    extensions: aki ? [new x509.AuthorityKeyIdentifierExtension(aki)] : [],
  });
  return cert.toString('pem');
}

function res(statusCode: number, body: unknown, headers: Record<string, string> = {}) {
  return { statusCode, headers, body } as any;
}

const DIR = {
  newNonce: 'https://ca.test/nonce',
  newAccount: 'https://ca.test/acct',
  newOrder: 'https://ca.test/order',
  revokeCert: 'https://ca.test/revoke',
  keyChange: 'https://ca.test/key',
  renewalInfo: 'https://ca.test/renewal-info',
};
const WINDOW = { start: '2026-03-01T00:00:00Z', end: '2026-03-03T00:00:00Z' };

afterEach(() => {
  jest.restoreAllMocks();
});

describe('certificateId (RFC 9773 §4.1)', () => {
  it('matches the RFC example, keeping the DER sign byte of the serial', async () => {
    expect(certificateId(await makeCert('0087654321', RFC_AKI))).toBe(RFC_ID);
  });

  it('adds no sign byte to a serial whose high bit is clear', async () => {
    expect(certificateId(await makeCert('0102', RFC_AKI)).split('.')[1]).toBe('AQI');
  });

  it('uses the first certificate of a chain', async () => {
    const chain = (await makeCert('0087654321', RFC_AKI)) + (await makeCert('05', RFC_AKI));
    expect(certificateId(chain)).toBe(RFC_ID);
  });

  it('throws RenewalInfoError without an Authority Key Identifier', async () => {
    const pem = await makeCert('01', null);
    expect(() => certificateId(pem)).toThrow(RenewalInfoError);
  });
});

describe('parseRenewalInfo', () => {
  const now = Date.parse('2026-02-01T00:00:00Z');
  const url = 'https://ca.test/renewal-info/x';

  it('parses the window and explanationURL', () => {
    const info = parseRenewalInfo(
      url,
      { suggestedWindow: WINDOW, explanationURL: 'https://ca.test/why' },
      { 'retry-after': '21600' },
      now,
    );
    expect(info.suggestedWindow.start.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(info.suggestedWindow.end.toISOString()).toBe('2026-03-03T00:00:00.000Z');
    expect(info.explanationURL).toBe('https://ca.test/why');
    expect(info.retryAfter.getTime() - now).toBe(21_600_000);
  });

  it.each([
    [undefined, 6 * 3600_000],
    ['10', 60_000],
    [String(3 * 86400), 86_400_000],
    ['garbage', 6 * 3600_000],
  ])('Retry-After %s → next fetch after %d ms', (value, expected) => {
    const headers: Record<string, string> = value === undefined ? {} : { 'Retry-After': value };
    const info = parseRenewalInfo(url, { suggestedWindow: WINDOW }, headers, now);
    expect(info.retryAfter.getTime() - now).toBe(expected);
    expect('explanationURL' in info).toBe(false);
  });

  it.each([
    { suggestedWindow: { start: WINDOW.end, end: WINDOW.start } },
    { suggestedWindow: { start: WINDOW.start, end: WINDOW.start } },
    { suggestedWindow: { start: 'soon', end: WINDOW.end } },
    { suggestedWindow: null },
    {},
    'not json',
  ])('rejects an invalid window %#', (body) => {
    expect(() => parseRenewalInfo(url, body, {}, now)).toThrow(RenewalInfoError);
  });
});

describe('shouldRenew', () => {
  const info = {
    suggestedWindow: { start: new Date(WINDOW.start), end: new Date(WINDOW.end) },
  };
  it('is false before the window and true after it', () => {
    expect(shouldRenew(info, new Date('2026-02-28T23:59:59Z'), 0)).toBe(false);
    expect(shouldRenew(info, new Date('2026-03-03T00:00:00Z'), 0.999)).toBe(true);
  });
  it('renews once the random instant inside the window has passed', () => {
    const mid = new Date('2026-03-02T00:00:00Z');
    expect(shouldRenew(info, mid, 0.25)).toBe(true);
    expect(shouldRenew(info, mid, 0.75)).toBe(false);
  });
});

describe('AcmeClient.getRenewalInfo', () => {
  it('GETs renewalInfo/<id>, retries a 503, and fetches again on the next call', async () => {
    const pem = await makeCert('0087654321', RFC_AKI);
    const get = jest
      .spyOn(AcmeHttpClient.prototype, 'get')
      .mockResolvedValueOnce(res(200, DIR))
      .mockResolvedValueOnce(
        res(503, { type: 'urn:ietf:params:acme:error:serverInternal' }, { 'retry-after': '0' }),
      )
      .mockResolvedValueOnce(res(200, { suggestedWindow: WINDOW }, { 'retry-after': '3600' }))
      .mockResolvedValueOnce(
        res(200, {
          suggestedWindow: { start: '2026-02-01T00:00:00Z', end: '2026-02-02T00:00:00Z' },
        }),
      );
    const client = new AcmeClient('https://ca.test/dir');

    const first = await client.getRenewalInfo(pem);
    expect(first.suggestedWindow.start.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    const second = await client.getRenewalInfo(pem);
    expect(second.suggestedWindow.start.toISOString()).toBe('2026-02-01T00:00:00.000Z');

    expect(get.mock.calls.map((c) => c[0])).toEqual([
      'https://ca.test/dir',
      `https://ca.test/renewal-info/${RFC_ID}`,
      `https://ca.test/renewal-info/${RFC_ID}`,
      `https://ca.test/renewal-info/${RFC_ID}`,
    ]);
  });

  it('throws RenewalInfoError when the directory has no renewalInfo', async () => {
    const { renewalInfo: _omit, ...noAri } = DIR;
    jest.spyOn(AcmeHttpClient.prototype, 'get').mockResolvedValueOnce(res(200, noAri));
    await expect(
      new AcmeClient('https://ca.test/dir').getRenewalInfo(await makeCert('01', RFC_AKI)),
    ).rejects.toBeInstanceOf(RenewalInfoError);
  });

  it('maps a 404 problem to a typed error', async () => {
    jest
      .spyOn(AcmeHttpClient.prototype, 'get')
      .mockResolvedValueOnce(res(200, DIR))
      .mockResolvedValueOnce(
        res(404, { type: 'urn:ietf:params:acme:error:malformed', detail: 'unknown cert' }),
      );
    await expect(
      new AcmeClient('https://ca.test/dir').getRenewalInfo(await makeCert('01', RFC_AKI)),
    ).rejects.toThrow(/unknown cert/);
  });
});

describe('createOrder replaces (RFC 9773 §5)', () => {
  function manager(payloads: unknown[]): AcmeOrderManager {
    const signer = {
      getDirectory: async () => DIR,
      signedPost: async (_url: string, payload: unknown) => {
        payloads.push(payload);
        return res(201, { status: 'pending' }, { location: 'https://ca.test/order/1' });
      },
    } as unknown as AcmeRequestSigner;
    return new AcmeOrderManager(signer);
  }

  it('sends replaces only when given', async () => {
    const payloads: unknown[] = [];
    await manager(payloads).createOrder(['a.test'], { replaces: RFC_ID });
    await manager(payloads).createOrder(['a.test']);
    expect(payloads[0]).toEqual({
      identifiers: [{ type: 'dns', value: 'a.test' }],
      replaces: RFC_ID,
    });
    expect(payloads[1]).toEqual({ identifiers: [{ type: 'dns', value: 'a.test' }] });
  });

  it('maps the alreadyReplaced problem to AlreadyReplacedError', () => {
    const err = createErrorFromProblem(
      { type: 'urn:ietf:params:acme:error:alreadyReplaced', detail: 'already replaced' },
      {},
      409,
    );
    expect(err).toBeInstanceOf(AlreadyReplacedError);
  });
});
