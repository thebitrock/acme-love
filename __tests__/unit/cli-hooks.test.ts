import { describe, it, expect } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  hookEnv,
  removeWebrootFile,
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
    );
    expect(readFileSync(out, 'utf8')).toBe(value);
    expect(existsSync(join(dir, 'pwned'))).toBe(false);
  });
  it('rejects when the command exits non-zero', async () => {
    await expect(runHook('exit 3', {})).rejects.toThrow(/exit code 3/);
  });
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
