import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';

type AnyFn = (...args: any[]) => any;
const handleCertCommand = jest.fn<AnyFn>();
const handleStatusCommand = jest.fn<AnyFn>();
jest.unstable_mockModule('../../src/cli/commands/cert.js', () => ({ handleCertCommand }));
jest.unstable_mockModule('../../src/cli/commands/lifecycle.js', () => ({
  handleStatusCommand,
  handleRenewCommand: jest.fn(),
  handleRevokeCommand: jest.fn(),
}));

const { runCli } = await import('../../src/cli/program.js');
const { ChallengeError, DNSError, RateLimitedError } = await import('../../src/index.js');
const { EXIT, UsageError, exitCodeFor } = await import('../../src/cli/utils/errors.js');
const { hasDirectoryFlag, presetUrl, resolveDirectoryUrl } =
  await import('../../src/cli/utils/directories.js');

let out: jest.SpiedFunction<typeof console.log>;
let err: jest.SpiedFunction<typeof console.error>;
beforeEach(() => {
  process.env.ACME_CLI_TEST = '1';
  out = jest.spyOn(console, 'log').mockImplementation(() => {});
  err = jest.spyOn(console, 'error').mockImplementation(() => {});
  handleCertCommand.mockReset();
  handleStatusCommand.mockReset();
});
afterEach(() => {
  delete process.env.ACME_CLI_TEST;
  jest.restoreAllMocks();
});

const stdoutJson = () => JSON.parse(out.mock.calls.map((c) => c.join(' ')).join('\n'));

describe('--json (#113)', () => {
  test('prints only the result object on stdout; logs go to stderr', async () => {
    handleStatusCommand.mockImplementation(async () => {
      console.log('human line');
      return { names: ['a.test'], daysLeft: 5 };
    });
    await runCli(['status', '--cert', 'a.crt', '--json']);
    expect(stdoutJson()).toEqual({ ok: true, names: ['a.test'], daysLeft: 5 });
    expect(err).toHaveBeenCalledWith('human line');
  });

  test('reports an error as JSON with its exit code', async () => {
    handleCertCommand.mockRejectedValue(new UsageError('--email is required with --yes'));
    await runCli(['cert', '-d', 'a.test', '--staging', '--json']);
    expect(stdoutJson()).toEqual({
      ok: false,
      error: '--email is required with --yes',
      exitCode: EXIT.usage,
    });
  });

  test('implies --yes and passes the new file and provider options', async () => {
    handleCertCommand.mockResolvedValue({ domains: ['a.test'] });
    await runCli([
      'cert',
      '-d',
      'a.test',
      '--provider',
      'google',
      '--env',
      'staging',
      '--cert-file',
      'out/c.pem',
      '--key-file',
      'out/k.pem',
      '--json',
    ]);
    expect(handleCertCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        yes: true,
        provider: 'google',
        env: 'staging',
        certFile: 'out/c.pem',
        keyFile: 'out/k.pem',
      }),
    );
  });
});

describe('exit codes', () => {
  test.each([
    [new UsageError('x'), EXIT.usage],
    [ChallengeError.invalid('dns-01', 'a.test'), EXIT.challenge],
    [new DNSError('no TXT record'), EXIT.challenge],
    [new RateLimitedError('slow down'), EXIT.ca],
    [new Error('boom'), EXIT.error],
  ])('%p → %d', (e, code) => {
    expect(exitCodeFor(e)).toBe(code);
  });
});

describe('--provider / --env', () => {
  test('resolves presets, production by default', async () => {
    expect(presetUrl('letsencrypt', 'staging')).toMatch(/staging/);
    expect(await resolveDirectoryUrl({ provider: 'google' })).toBe(
      presetUrl('google', 'production'),
    );
    expect(await resolveDirectoryUrl({ env: 'staging' })).toBe(presetUrl('letsencrypt', 'staging'));
    expect(hasDirectoryFlag({ provider: 'zerossl' })).toBe(true);
    expect(hasDirectoryFlag({})).toBe(false);
  });
  test('rejects an unknown preset with a usage error listing the valid ones', () => {
    expect(() => presetUrl('zerossl', 'staging')).toThrow(UsageError);
    expect(() => presetUrl('nope')).toThrow(/letsencrypt\/staging/);
  });
});
