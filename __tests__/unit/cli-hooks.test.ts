import { describe, it, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ChallengeError } from '../../src/index.js';
import { EXIT, exitCodeFor } from '../../src/cli/utils/errors.js';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  hookEnv,
  removeWebrootFile,
  runDeployHook,
  runHook,
  webrootPath,
  writeWebrootFile,
} from '../../src/cli/utils/hooks.js';

const dnsPrep = { target: '_acme-challenge.example.com', value: 'txt-value' };
const httpPrep = {
  target: 'http://example.com/.well-known/acme-challenge/tok_EN-1',
  value: 'tok_EN-1.thumb',
  additional: { token: 'tok_EN-1' },
};
const tmp = (): string => mkdtempSync(join(tmpdir(), 'acme-hooks-'));

describe('hookEnv', () => {
  it('describes a DNS-01 record', () => {
    expect(hookEnv(dnsPrep)).toEqual({
      ACME_RECORD_NAME: '_acme-challenge.example.com',
      ACME_RECORD_VALUE: 'txt-value',
      ACME_DOMAIN: 'example.com',
      ACME_TOKEN: '',
    });
  });
  it('describes an HTTP-01 file', () => {
    expect(hookEnv(httpPrep)).toMatchObject({ ACME_DOMAIN: 'example.com', ACME_TOKEN: 'tok_EN-1' });
  });
});

describe('runHook', () => {
  it('passes values in the environment, not through the shell', async () => {
    const dir = tmp();
    const out = join(dir, 'out.txt');
    const value = '$(touch pwned); `touch pwned2` "quoted"';
    // node -e reads the env var: the same command works under sh and cmd.exe
    await runHook(
      `node -e "require('fs').writeFileSync(process.env.OUT, process.env.ACME_RECORD_VALUE)"`,
      { ACME_RECORD_VALUE: value, OUT: out },
      'dns-01',
    );
    expect(readFileSync(out, 'utf8')).toBe(value);
    expect(existsSync(join(dir, 'pwned'))).toBe(false);
  });
  it('rejects with a ChallengeError (exit code 3) when the command exits non-zero', async () => {
    const err = await runHook('exit 3', {}, 'dns-01').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChallengeError);
    expect((err as Error).message).toMatch(/exit code 3/);
    expect(exitCodeFor(err)).toBe(EXIT.challenge);
  });
  it('sends hook stdout to stderr so --json stdout stays clean (#138)', () => {
    // runHook shares this process's fds, which Jest does not capture: run a separate process.
    const script = `
      import { runHook } from './src/cli/utils/hooks.ts';
      await runHook('node -e "console.log(\\'from-hook\\')"', {}, 'dns-01');
    `;
    const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
    const r = spawnSync(process.execPath, [tsx, '--input-type=module', '-e', script], {
      encoding: 'utf8',
    });
    expect(r.stderr).toContain('from-hook');
    expect(r.stdout).not.toContain('from-hook');
  }, 30_000);
});

describe('webroot files', () => {
  it('writes and removes <webroot>/.well-known/acme-challenge/<token>', async () => {
    const root = tmp();
    await writeWebrootFile(root, httpPrep);
    const path = join(root, '.well-known', 'acme-challenge', 'tok_EN-1');
    expect(readFileSync(path, 'utf8')).toBe('tok_EN-1.thumb');
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o644);
    await removeWebrootFile(root, httpPrep);
    expect(existsSync(path)).toBe(false);
  });
  it.each(['../../etc/passwd', 'a/b', '', undefined])('rejects token %p', (token) => {
    expect(() => webrootPath('/srv', { ...httpPrep, additional: { token } })).toThrow(
      /no valid token/,
    );
  });
});

describe('runDeployHook (#141)', () => {
  it('runs with the certificate, key and domains in the environment', async () => {
    const out = join(tmp(), 'env.json');
    await runDeployHook(
      `node -e "const e=process.env;require('fs').writeFileSync('${out.replace(/\\/g, '/')}', JSON.stringify([e.ACME_CERT_FILE,e.ACME_KEY_FILE,e.ACME_DOMAINS]))"`,
      { certFile: '/etc/ssl/a.crt', keyFile: '/etc/ssl/a.key', domains: ['a.test', '*.a.test'] },
    );
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual([
      '/etc/ssl/a.crt',
      '/etc/ssl/a.key',
      'a.test,*.a.test',
    ]);
  });

  it('a failed deploy hook says the certificate was written', async () => {
    await expect(
      runDeployHook('exit 5', { certFile: 'c', keyFile: 'k', domains: ['a.test'] }),
    ).rejects.toThrow(
      /certificate was written, but the deploy hook "exit 5" failed \(exit code 5\)/,
    );
  });
});

describe('exit codes follow the documented table (#187)', () => {
  it('deploy hook failure after writing the files exits 5', async () => {
    const err = await runDeployHook('exit 1', {
      certFile: 'c',
      keyFile: 'k',
      domains: ['a'],
    }).catch((e: unknown) => e);
    expect(exitCodeFor(err)).toBe(EXIT.deploy);
    expect(EXIT.deploy).toBe(5);
  });

  it('an unknown algorithm is a usage error (2)', async () => {
    const { parseAlgorithm } = await import('../../src/cli/utils/algorithms.js');
    let err: unknown;
    try {
      parseAlgorithm('ec-p999');
    } catch (e) {
      err = e;
    }
    expect(exitCodeFor(err)).toBe(EXIT.usage);
  });
});
