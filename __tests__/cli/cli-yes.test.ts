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
  test('fails instead of prompting for a missing email', async () => {
    await expect(handleCertCommand({ yes: true, domain: ['a.test'] })).rejects.toThrow(
      '--email is required with --yes',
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
