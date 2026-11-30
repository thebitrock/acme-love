import { X509Certificate } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AcmeAccount,
  AcmeClient,
  REVOCATION_REASON,
  certificateId,
  shouldRenew,
  type AcmeRenewalInfo,
} from '../../index.js';
import { heading, kv, symbols } from '../logger.js';
import { loadAccountKey } from '../utils/account-key.js';
import { resolveDirectoryUrl } from '../utils/directories.js';
import { handleCertCommand, type CertCommandOptions } from './cert.js';

const DAY_MS = 86_400_000;

interface DirectoryFlags {
  staging?: boolean;
  production?: boolean;
  directory?: string;
}

/** DNS names, expiry and remaining days of the first certificate in a PEM file. */
export function certificateInfo(pem: string, now: Date = new Date()) {
  const cert = new X509Certificate(pem);
  const names = (cert.subjectAltName ?? '')
    .split(', ')
    .filter((n) => n.startsWith('DNS:'))
    .map((n) => n.slice(4));
  const notAfter = new Date(cert.validTo);
  return { names, notAfter, daysLeft: Math.floor((notAfter.getTime() - now.getTime()) / DAY_MS) };
}

export interface RenewalDecision {
  due: boolean;
  reason: string;
  /** ARI identifier to send as `replaces` (only when the CA supports ARI) */
  replaces?: string;
  info?: AcmeRenewalInfo;
}

/**
 * Renew when the CA's ARI window says so (RFC 9773); when the CA has no ARI or
 * the request fails, renew when fewer than `daysBefore` days are left.
 */
export async function renewalDecision(
  client: AcmeClient,
  pem: string,
  daysBefore: number,
  now: Date = new Date(),
): Promise<RenewalDecision> {
  const { notAfter, daysLeft } = certificateInfo(pem, now);
  if (notAfter <= now) return { due: true, reason: 'certificate has expired' };
  try {
    const info = await client.getRenewalInfo(pem);
    const { start, end } = info.suggestedWindow;
    const window = `${start.toISOString()} .. ${end.toISOString()}`;
    return shouldRenew(info, now)
      ? {
          due: true,
          reason: `inside the CA's renewal window ${window}`,
          replaces: certificateId(pem),
          info,
        }
      : { due: false, reason: `CA suggests renewing in ${window}`, info };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    const due = daysLeft < daysBefore;
    return {
      due,
      reason: `${daysLeft} day(s) left, threshold ${daysBefore} (no renewal info: ${why})`,
    };
  }
}

/** `status --cert <file>`: names, expiry and, with a directory, the ARI window. */
export async function handleStatusCommand(opts: DirectoryFlags & { cert: string }): Promise<void> {
  const pem = readFileSync(opts.cert, 'utf8');
  const { names, notAfter, daysLeft } = certificateInfo(pem);
  heading('Certificate');
  kv('Names', names.join(', '));
  kv('Expires', `${notAfter.toISOString()} (${daysLeft} day(s))`);
  if (!opts.staging && !opts.production && !opts.directory) return;
  const client = new AcmeClient(await resolveDirectoryUrl(opts));
  const decision = await renewalDecision(client, pem, 30);
  kv('Renewal', `${decision.due ? 'due' : 'not due'}: ${decision.reason}`);
  if (decision.info?.explanationURL) kv('Explanation', decision.info.explanationURL);
}

/** `renew --cert <file>`: re-issue for the same names when renewal is due. */
export async function handleRenewCommand(
  opts: CertCommandOptions & { cert: string; daysBefore?: number },
): Promise<void> {
  const pem = readFileSync(opts.cert, 'utf8');
  const { names } = certificateInfo(pem);
  const client = new AcmeClient(await resolveDirectoryUrl(opts));
  const decision = await renewalDecision(client, pem, opts.daysBefore ?? 30);
  if (!decision.due) {
    console.log(`${symbols.info} Not due: ${decision.reason}`);
    return;
  }
  console.log(`${symbols.info} Renewing: ${decision.reason}`);
  await handleCertCommand({
    ...opts,
    domain: opts.domain ?? names,
    ...(decision.replaces !== undefined && { replaces: decision.replaces }),
  });
}

/** Revocation reason from a number (0-5) or a REVOCATION_REASON name, any case. */
export function parseRevocationReason(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const key = value
    .replace(/[- ]/g, '_')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toUpperCase();
  const code = (REVOCATION_REASON as Record<string, number>)[key];
  if (code === undefined) {
    throw new Error(
      `Unknown revocation reason "${value}"; use 0-5 or ${Object.keys(REVOCATION_REASON).join(', ')}`,
    );
  }
  return code;
}

/** `revoke --cert <file> [--reason]`: revoke with the account that issued it. */
export async function handleRevokeCommand(
  opts: DirectoryFlags & { cert: string; reason?: string; accountKey?: string; output?: string },
): Promise<void> {
  const pem = readFileSync(opts.cert, 'utf8');
  const reason = parseRevocationReason(opts.reason);
  const accountKeyPath =
    opts.accountKey || join(opts.output || './certificates', 'account-key.json');
  const { keys, kid } = await loadAccountKey(accountKeyPath);
  if (!kid) throw new Error(`Account key ${accountKeyPath} has no registered account (kid)`);
  const client = new AcmeClient(await resolveDirectoryUrl(opts));
  await new AcmeAccount(client, keys, { kid }).revokeCertificate(pem, reason);
  console.log(`${symbols.success} Certificate revoked`);
}
