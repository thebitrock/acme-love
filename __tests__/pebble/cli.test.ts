/**
 * The CLI end to end against Pebble (#143): cert, renew, account show, revoke.
 * Runs the real `src/cli.ts` in a child process. Skipped unless PEBBLE_DIRECTORY is set.
 */
import { describe, it, expect, beforeAll } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DIRECTORY = process.env.PEBBLE_DIRECTORY;
const CHALLTESTSRV = process.env.CHALLTESTSRV_URL ?? 'http://localhost:8055';
const CA_FILE = resolve(process.env.PEBBLE_CA ?? '.pebble/pebble.minica.pem');
const suite = DIRECTORY ? describe : describe.skip;

// Publishes the TXT record through challtestsrv; the values come only from the environment
const DNS_HOOK =
  `node -e "fetch(process.env.CTS+'/set-txt',{method:'POST',body:JSON.stringify(` +
  `{host:process.env.ACME_RECORD_NAME+'.',value:process.env.ACME_RECORD_VALUE})})` +
  `.then(r=>process.exit(r.ok?0:1))"`;

interface Run {
  code: number | null;
  json: Record<string, unknown>;
  stderr: string;
}

function cli(dir: string, args: string[]): Run {
  const r = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      resolve('src/cli.ts'),
      ...args,
      '-o',
      join(dir, 'certificates'),
      '--directory',
      DIRECTORY as string,
      '--json',
    ],
    {
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, NODE_EXTRA_CA_CERTS: CA_FILE, CTS: CHALLTESTSRV, NO_COLOR: '1' },
    },
  );
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(r.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`no JSON on stdout (exit ${r.status}):\n${r.stdout}\n${r.stderr}`);
  }
  return { code: r.status, json, stderr: r.stderr };
}

suite('CLI against Pebble', () => {
  let dir: string;
  const domain = `cli-${process.pid}.example.com`;
  const certFile = (): string => join(dir, 'certificates', `${domain}.crt`);
  const issue = ['-d', domain, '-e', 'admin@example.com', '--dns-hook', DNS_HOOK, '--no-precheck'];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'acme-love-cli-'));
  });

  it('cert issues a certificate and writes the key with mode 0600', () => {
    const r = cli(dir, ['cert', ...issue]);
    expect(r).toMatchObject({ code: 0, json: { ok: true } });
    expect(readFileSync(certFile(), 'utf8')).toContain('BEGIN CERTIFICATE');
    if (process.platform !== 'win32') {
      expect(statSync(join(dir, 'certificates', `${domain}.key`)).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, 'certificates', 'account-key.json')).mode & 0o777).toBe(0o600);
    }
  });

  it('renew of a fresh certificate is not due and changes nothing', () => {
    const before = readFileSync(certFile(), 'utf8');
    const r = cli(dir, ['renew', '--cert', certFile(), ...issue]);
    expect(r).toMatchObject({ code: 0, json: { ok: true, renewed: false } });
    expect(readFileSync(certFile(), 'utf8')).toBe(before);
  });

  it('account show finds the account', () => {
    const r = cli(dir, ['account', 'show']);
    expect(r.code).toBe(0);
    expect(JSON.stringify(r.json)).toContain('valid');
  });

  it('revoke, then renew rewrites the file given in --cert', () => {
    const before = readFileSync(certFile(), 'utf8');
    expect(cli(dir, ['revoke', '--cert', certFile()])).toMatchObject({
      code: 0,
      json: { ok: true, revoked: true },
    });
    const r = cli(dir, ['renew', '--cert', certFile(), ...issue, '--days-before', '100000']);
    expect(r).toMatchObject({ code: 0, json: { ok: true, renewed: true } });
    const after = readFileSync(certFile(), 'utf8');
    expect(after).toContain('BEGIN CERTIFICATE');
    expect(after).not.toBe(before);
  });

  it('a usage error exits 2 with JSON', () => {
    expect(cli(dir, ['cert'])).toMatchObject({ code: 2, json: { ok: false } });
  });
});
