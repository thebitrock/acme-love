import { spawn } from 'child_process';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import type { ChallengePreparation } from '../../index.js';

/**
 * Environment for --dns-hook / --cleanup-hook. Values go through the
 * environment, never into the command string, so they cannot inject shell code.
 */
export function hookEnv(prep: ChallengePreparation): Record<string, string> {
  const token = typeof prep.additional?.token === 'string' ? prep.additional.token : '';
  const domain = token
    ? new URL(prep.target).hostname
    : prep.target.replace(/^_acme-challenge\./, '');
  return {
    ACME_RECORD_NAME: prep.target,
    ACME_RECORD_VALUE: prep.value,
    ACME_DOMAIN: domain,
    ACME_TOKEN: token,
  };
}

/** Run `command` in a shell with `env` added; rejects when it exits non-zero. */
export function runHook(command: string, env: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      shell: true,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Hook "${command}" failed (${signal ?? `exit code ${code}`})`));
    });
  });
}

/** `<webroot>/.well-known/acme-challenge/<token>`; the token is checked to be base64url. */
export function webrootPath(webroot: string, prep: ChallengePreparation): string {
  const token = prep.additional?.token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('HTTP-01 challenge has no valid token');
  }
  return join(webroot, '.well-known', 'acme-challenge', token);
}

export async function writeWebrootFile(webroot: string, prep: ChallengePreparation): Promise<void> {
  const path = webrootPath(webroot, prep);
  await mkdir(join(webroot, '.well-known', 'acme-challenge'), { recursive: true });
  await writeFile(path, prep.value, { mode: 0o644 });
}

export async function removeWebrootFile(
  webroot: string,
  prep: ChallengePreparation,
): Promise<void> {
  await rm(webrootPath(webroot, prep), { force: true });
}
