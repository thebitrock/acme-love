import { spawn } from 'child_process';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { ChallengeError, type ChallengePreparation } from '../../index.js';
import { DeployHookError } from './errors.js';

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

/**
 * Run `command` in a shell with `env` added. Its stdout goes to stderr, so
 * `--json` output stays one JSON object. Resolves with why it failed, if it did.
 */
function execHook(command: string, env: Record<string, string>): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      shell: true,
      stdio: ['inherit', 2, 'inherit'],
      env: { ...process.env, ...env },
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      resolve(
        code === 0 ? undefined : `hook "${command}" failed (${signal ?? `exit code ${code}`})`,
      );
    });
  });
}

/** A challenge hook; a non-zero exit rejects with a `ChallengeError` (exit code 3). */
export async function runHook(
  command: string,
  env: Record<string, string>,
  challengeType: string,
): Promise<void> {
  const why = await execHook(command, env);
  if (why) throw ChallengeError.preparationFailed(challengeType, why);
}

/**
 * --deploy-hook: runs once after a new certificate and key were written, with
 * ACME_CERT_FILE, ACME_KEY_FILE and ACME_DOMAINS (comma-separated) set.
 */
export async function runDeployHook(
  command: string,
  files: { certFile: string; keyFile: string; domains: string[] },
): Promise<void> {
  const why = await execHook(command, {
    ACME_CERT_FILE: files.certFile,
    ACME_KEY_FILE: files.keyFile,
    ACME_DOMAINS: files.domains.join(','),
  });
  if (why) throw new DeployHookError(`The certificate was written, but the deploy ${why}`);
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
