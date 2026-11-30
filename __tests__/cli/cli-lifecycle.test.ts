import { jest, describe, test, expect, beforeAll, afterEach } from '@jest/globals';
import { webcrypto } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as x509 from '@peculiar/x509';

type AnyFn = (...args: any[]) => any;
const handleCertCommand = jest.fn<AnyFn>(async () => {});
jest.unstable_mockModule('../../src/cli/commands/cert.js', () => ({ handleCertCommand }));

const {
  AcmeAccount,
  AcmeClient,
  AlreadyReplacedError,
  RenewalInfoError,
  certificateId,
  generateKeyPair,
  provider,
} = await import('../../src/index.js');
const lifecycle = await import('../../src/cli/commands/lifecycle.js');
const { saveAccountKey, saveAccountKid } = await import('../../src/cli/utils/account-key.js');

x509.cryptoProvider.set(webcrypto as any);
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const DAY = 86_400_000;
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);

async function makeCert(daysLeft: number, ip?: string): Promise<string> {
  const keys = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '0102',
    name: 'CN=a.test',
    notBefore: new Date(NOW.getTime() - 60 * DAY),
    notAfter: new Date(NOW.getTime() + daysLeft * DAY),
    keys: keys as any,
    signingAlgorithm: ALG,
    extensions: [
      new x509.SubjectAlternativeNameExtension([
        { type: 'dns', value: 'a.test' },
        { type: 'dns', value: '*.a.test' },
        ...(ip ? [{ type: 'ip' as const, value: ip }] : []),
      ]),
      new x509.AuthorityKeyIdentifierExtension('0102030405'),
    ],
  });
  return cert.toString('pem');
}

const window = (startDays: number, endDays: number) => ({
  suggestedWindow: {
    start: new Date(NOW.getTime() + startDays * DAY),
    end: new Date(NOW.getTime() + endDays * DAY),
  },
  retryAfter: new Date(NOW.getTime() + DAY),
});

let pem30: string;
beforeAll(async () => {
  pem30 = await makeCert(30);
});
afterEach(() => {
  jest.restoreAllMocks();
  handleCertCommand.mockClear();
});

const client = () => new AcmeClient('https://ca.test/dir');

describe('certificateInfo', () => {
  test('reads DNS names and days left', () => {
    expect(lifecycle.certificateInfo(pem30, NOW)).toMatchObject({
      names: ['a.test', '*.a.test'],
      daysLeft: 30,
    });
  });
});

describe('renewalDecision', () => {
  test('due inside a passed ARI window, with replaces', async () => {
    jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue(window(-2, -1));
    const d = await lifecycle.renewalDecision(client(), pem30, 30, NOW);
    expect(d).toMatchObject({ due: true, replaces: certificateId(pem30) });
  });
  test('not due before the ARI window, even below --days-before', async () => {
    jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue(window(5, 6));
    const d = await lifecycle.renewalDecision(client(), pem30, 60, NOW);
    expect(d.due).toBe(false);
    expect(d.replaces).toBeUndefined();
  });
  test.each([
    [31, true],
    [30, false],
  ])('without ARI falls back to --days-before %d → due %p', async (days, due) => {
    jest
      .spyOn(AcmeClient.prototype, 'getRenewalInfo')
      .mockRejectedValue(RenewalInfoError.notSupported('https://ca.test/dir'));
    const d = await lifecycle.renewalDecision(client(), pem30, days, NOW);
    expect(d.due).toBe(due);
    expect(d.reason).toMatch(/does not support ARI/);
  });
  test('an expired certificate is due without asking the CA', async () => {
    const spy = jest.spyOn(AcmeClient.prototype, 'getRenewalInfo');
    const d = await lifecycle.renewalDecision(client(), await makeCert(-1), 30, NOW);
    expect(d.due).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('renew / status / revoke commands', () => {
  const certFile = (pem: string): string => {
    const path = join(mkdtempSync(join(tmpdir(), 'acme-life-')), 'a.crt');
    writeFileSync(path, pem);
    return path;
  };

  test('renew re-issues for the same names with replaces when due', async () => {
    const pem = await makeCert(5);
    jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue(window(-30, -1));
    await lifecycle.handleRenewCommand({ cert: certFile(pem), staging: true, yes: true });
    expect(handleCertCommand).toHaveBeenCalledWith(
      expect.objectContaining({ domain: ['a.test', '*.a.test'], replaces: certificateId(pem) }),
    );
  });

  test('renew writes back to --cert and its sibling .key, keeping IP names', async () => {
    const pem = await makeCert(5, '192.0.2.1');
    jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue(window(-30, -1));
    const dir = mkdtempSync(join(tmpdir(), 'acme-life-'));
    const cert = join(dir, 'site.pem');
    writeFileSync(cert, pem);
    await lifecycle.handleRenewCommand({ cert, staging: true, yes: true });
    expect(handleCertCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        certFile: cert,
        keyFile: join(dir, 'site.key'),
        domain: ['a.test', '*.a.test', '192.0.2.1'],
      }),
    );
  });

  test('renew keeps explicit --cert-file / --key-file', async () => {
    jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue(window(-30, -1));
    await lifecycle.handleRenewCommand({
      cert: certFile(await makeCert(5)),
      certFile: '/x/out.crt',
      keyFile: '/x/out.key',
      staging: true,
      yes: true,
    });
    expect(handleCertCommand).toHaveBeenCalledWith(
      expect.objectContaining({ certFile: '/x/out.crt', keyFile: '/x/out.key' }),
    );
  });

  test('siblingKeyPath', () => {
    expect(lifecycle.siblingKeyPath('/a/b.crt')).toBe('/a/b.key');
    expect(lifecycle.siblingKeyPath('/a/b.c/site')).toBe('/a/b.c/site.key');
  });

  test('renew orders again without replaces after alreadyReplaced (#139)', async () => {
    const pem = await makeCert(5);
    jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue(window(-30, -1));
    handleCertCommand.mockRejectedValueOnce(new AlreadyReplacedError('already replaced'));
    await lifecycle.handleRenewCommand({ cert: certFile(pem), staging: true, yes: true });
    expect(handleCertCommand).toHaveBeenCalledTimes(2);
    expect(handleCertCommand.mock.calls[0]![0]).toHaveProperty('replaces', certificateId(pem));
    expect(handleCertCommand.mock.calls[1]![0]).not.toHaveProperty('replaces');
  });

  test('renew does nothing when not due', async () => {
    jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue(window(1000, 1001));
    await lifecycle.handleRenewCommand({ cert: certFile(pem30), staging: true });
    expect(handleCertCommand).not.toHaveBeenCalled();
  });

  test('status works offline without a directory and asks ARI with one', async () => {
    const spy = jest.spyOn(AcmeClient.prototype, 'getRenewalInfo').mockResolvedValue({
      ...window(1, 2),
      explanationURL: 'https://ca.test/why',
    });
    const file = certFile(pem30);
    await lifecycle.handleStatusCommand({ cert: file });
    expect(spy).not.toHaveBeenCalled();
    await lifecycle.handleStatusCommand({ cert: file, directory: 'https://ca.test/dir' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test('revoke uses the saved account and the parsed reason', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acme-acct-'));
    const keyPath = join(dir, 'account-key.json');
    await saveAccountKey(
      keyPath,
      await generateKeyPair({ kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' }),
    );
    const revoke = jest.spyOn(AcmeAccount.prototype, 'revokeCertificate').mockResolvedValue();
    const find = jest
      .spyOn(AcmeAccount.prototype, 'findAccount')
      .mockResolvedValue({ accountUrl: 'https://x/acct/9' } as any);
    // No account URL for this CA in the file: looked up with onlyReturnExisting (#128)
    await lifecycle.handleRevokeCommand({
      cert: certFile(pem30),
      accountKey: keyPath,
      staging: true,
    });
    expect(find).toHaveBeenCalledTimes(1);
    saveAccountKid(keyPath, 'https://ca.test/acct/1', provider.letsencrypt.staging.directoryUrl);
    find.mockClear();
    await lifecycle.handleRevokeCommand({
      cert: certFile(pem30),
      accountKey: keyPath,
      staging: true,
      reason: 'keyCompromise',
    });
    expect(find).not.toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith(pem30, 1);
  });
});

describe('parseRevocationReason', () => {
  test.each([
    [undefined, undefined],
    ['4', 4],
    ['keyCompromise', 1],
    ['KEY_COMPROMISE', 1],
    ['superseded', 4],
    ['cessation-of-operation', 5],
  ])('%p → %p', (input, code) => {
    expect(lifecycle.parseRevocationReason(input)).toBe(code);
  });
  test('rejects an unknown name and lists the valid ones', () => {
    expect(() => lifecycle.parseRevocationReason('oops')).toThrow(/KEY_COMPROMISE/);
  });
});
