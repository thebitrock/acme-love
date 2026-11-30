import { jest, describe, test, expect } from '@jest/globals';

type AnyFn = (...args: any[]) => any;
const input = jest.fn<AnyFn>();
jest.unstable_mockModule('@inquirer/prompts', () => ({
  select: jest.fn(),
  input,
  confirm: jest.fn(),
}));

const { handleCertCommand } = await import('../../src/cli/commands/cert.js');

describe('cert --yes (#41)', () => {
  test('fails instead of prompting for a missing domain', async () => {
    await expect(handleCertCommand({ yes: true, email: 'a@b.test' })).rejects.toThrow(
      '--domain is required with --yes',
    );
    expect(input).not.toHaveBeenCalled();
  });
  test('does not require --email (#130)', async () => {
    // Gets past the email step and stops at the next missing flag
    await expect(handleCertCommand({ yes: true, domain: ['a.test'] })).rejects.toThrow(
      /--staging, --production, --directory or --provider is required/,
    );
    expect(input).not.toHaveBeenCalled();
  });
  test('rejects an invalid name before any request', async () => {
    await expect(
      handleCertCommand({ yes: true, domain: ['a.test,bad name'], email: 'a@b.test' }),
    ).rejects.toThrow(/Invalid domain name/);
  });
});

test('cert --yes needs a directory flag instead of prompting for one', async () => {
  await expect(
    handleCertCommand({ yes: true, domain: ['a.test'], email: 'a@b.test' }),
  ).rejects.toThrow('--staging, --production, --directory or --provider is required with --yes');
});

const { resolveDirectoryUrl } = await import('../../src/cli/utils/directories.js');
const { UsageError } = await import('../../src/cli/utils/errors.js');
const { handleRenewCommand, handleRevokeCommand } =
  await import('../../src/cli/commands/lifecycle.js');

describe('no directory menu without a terminal (#129)', () => {
  test.each([
    [{ yes: true }, '--yes'],
    [{ json: true }, '--json'],
    [{}, 'a non-interactive run'], // jest's stdin is not a TTY
  ])('%j fails with a usage error', async (opts, why) => {
    const err = await resolveDirectoryUrl(opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UsageError);
    expect((err as Error).message).toContain(why);
    expect(input).not.toHaveBeenCalled();
  });

  test('renew --yes and revoke --json never show the menu', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const cert = join(mkdtempSync(join(tmpdir(), 'acme-yes-')), 'c.pem');
    writeFileSync(cert, 'not read before the directory is resolved');
    await expect(handleRenewCommand({ cert, yes: true })).rejects.toBeInstanceOf(UsageError);
    await expect(handleRevokeCommand({ cert, json: true } as any)).rejects.toBeInstanceOf(
      UsageError,
    );
  });
});
