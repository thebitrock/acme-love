import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type AnyFn = (...args: any[]) => any;
const confirm = jest.fn<AnyFn>();
jest.unstable_mockModule('@inquirer/prompts', () => ({
  confirm,
  input: jest.fn(),
  select: jest.fn(),
}));

const { AcmeAccount, UnauthorizedError, generateKeyPair } = await import('../../src/index.js');
const account = await import('../../src/cli/commands/account.js');
const { handleRevokeCommand } = await import('../../src/cli/commands/lifecycle.js');
const { saveAccountKey, saveAccountKid } = await import('../../src/cli/utils/account-key.js');
const { EXIT, exitCodeFor } = await import('../../src/cli/utils/errors.js');

const DIR = 'https://ca.test/dir';
const KID = 'https://ca.test/acct/1';
const EC = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;

async function keyFile(kid?: string): Promise<string> {
  const path = join(mkdtempSync(join(tmpdir(), 'acme-acct-')), 'account-key.json');
  await saveAccountKey(path, (await generateKeyPair(EC)) as any);
  if (kid) saveAccountKid(path, kid, DIR);
  return path;
}
const fileKid = (path: string) => JSON.parse(readFileSync(path, 'utf8')).accounts?.[DIR];

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  confirm.mockReset();
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('account show / update', () => {
  test('show recovers and saves a missing kid with findAccount', async () => {
    const path = await keyFile();
    jest.spyOn(AcmeAccount.prototype, 'findAccount').mockImplementation(async function (this: any) {
      this.kid = KID;
      return { accountUrl: KID, account: { status: 'valid' } } as any;
    });
    jest
      .spyOn(AcmeAccount.prototype, 'getAccount')
      .mockResolvedValue({ status: 'valid', contact: [] } as any);
    expect(await account.handleAccountShow({ accountKey: path, directory: DIR })).toMatchObject({
      accountUrl: KID,
      status: 'valid',
    });
    expect(fileKid(path)).toBe(KID);
  });

  test('update sends the addresses, or an empty list with --clear-contact', async () => {
    const path = await keyFile(KID);
    const update = jest
      .spyOn(AcmeAccount.prototype, 'updateAccount')
      .mockResolvedValue({ status: 'valid' } as any);
    await account.handleAccountUpdate({
      accountKey: path,
      directory: DIR,
      email: ['a@b.test,c@d.test'],
    });
    await account.handleAccountUpdate({ accountKey: path, directory: DIR, clearContact: true });
    expect(update.mock.calls).toEqual([[{ contact: ['a@b.test', 'c@d.test'] }], [{ contact: [] }]]);
    await expect(account.handleAccountUpdate({ accountKey: path, directory: DIR })).rejects.toThrow(
      /--email/,
    );
  });

  test('a missing key file is a usage error', async () => {
    const err = await account
      .handleAccountShow({ accountKey: '/nonexistent/key.json', directory: DIR })
      .catch((e: unknown) => e);
    expect(exitCodeFor(err, false)).toBe(EXIT.usage);
  });
});

describe('account rollover', () => {
  test('replaces the key file with the new key and keeps the kid', async () => {
    const path = await keyFile(KID);
    const before = readFileSync(path, 'utf8');
    let nextOnDisk = false;
    jest.spyOn(AcmeAccount.prototype, 'rolloverKey').mockImplementation(async () => {
      nextOnDisk = existsSync(`${path}.next`) && fileKid(`${path}.next`) === KID;
    });
    await account.handleAccountRollover({ accountKey: path, directory: DIR, algo: 'ec-p384' });
    expect(nextOnDisk).toBe(true); // written before the request
    expect(existsSync(`${path}.next`)).toBe(false);
    expect(readFileSync(path, 'utf8')).not.toBe(before);
    expect(fileKid(path)).toBe(KID);
    expect(JSON.parse(readFileSync(path, 'utf8')).publicKey.crv).toBe('P-384');
  });

  test('keeps the old key file when the CA refuses', async () => {
    const path = await keyFile(KID);
    const before = readFileSync(path, 'utf8');
    jest.spyOn(AcmeAccount.prototype, 'rolloverKey').mockRejectedValue(new Error('refused'));
    await expect(
      account.handleAccountRollover({ accountKey: path, directory: DIR }),
    ).rejects.toThrow('refused');
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(existsSync(`${path}.next`)).toBe(false);
  });
});

describe('account deactivate', () => {
  test('asks first and does nothing when the answer is no', async () => {
    const path = await keyFile(KID);
    const deactivate = jest.spyOn(AcmeAccount.prototype, 'deactivate');
    confirm.mockResolvedValue(false);
    expect(await account.handleAccountDeactivate({ accountKey: path, directory: DIR })).toEqual({
      deactivated: false,
    });
    expect(deactivate).not.toHaveBeenCalled();
  });

  test('--yes deactivates without asking', async () => {
    const path = await keyFile(KID);
    jest
      .spyOn(AcmeAccount.prototype, 'deactivate')
      .mockResolvedValue({ status: 'deactivated' } as any);
    const result = await account.handleAccountDeactivate({
      accountKey: path,
      directory: DIR,
      yes: true,
    });
    expect(result).toMatchObject({ deactivated: true, status: 'deactivated' });
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('revoke --key-file', () => {
  test.each(['ec', 'rsa'] as const)('signs with the %s certificate key from PEM', async (type) => {
    const dir = mkdtempSync(join(tmpdir(), 'acme-rev-'));
    const { privateKey } =
      type === 'ec'
        ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
        : generateKeyPairSync('rsa', { modulusLength: 2048 });
    writeFileSync(join(dir, 'k.pem'), privateKey.export({ format: 'pem', type: 'pkcs8' }));
    writeFileSync(
      join(dir, 'c.pem'),
      '-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n',
    );
    const revoke = jest
      .spyOn(AcmeAccount.prototype, 'revokeCertificateWithKey')
      .mockResolvedValue();
    await handleRevokeCommand({
      cert: join(dir, 'c.pem'),
      keyFile: join(dir, 'k.pem'),
      reason: 'keyCompromise',
      directory: DIR,
    });
    const [, keys, reason] = revoke.mock.calls[0]!;
    expect(reason).toBe(1);
    expect((keys as any).privateKey.type).toBe('private');
    expect((keys as any).publicKey.type).toBe('public');
  });
});

describe('exit codes outside issuance', () => {
  test('unauthorized is a challenge failure only when issuing', () => {
    const e = new UnauthorizedError('account deactivated');
    expect(exitCodeFor(e, true)).toBe(EXIT.challenge);
    expect(exitCodeFor(e, false)).toBe(EXIT.ca);
  });
});
