import { readFileSync } from 'fs';
import { extname, join } from 'path';
import {
  AcmeAccount,
  AcmeClient,
  AlreadyReplacedError,
  REVOCATION_REASON,
  certificateId,
  inspectCertificate,
  shouldRenew,
  type AcmeRenewalInfo,
} from '../../index.js';
import { heading, kv, symbols } from '../logger.js';
import { importKeyPairPem, loadAccountKey } from '../utils/account-key.js';
import {
  hasDirectoryFlag,
  resolveDirectoryUrl,
  type DirectoryFlags,
} from '../utils/directories.js';
import { UsageError } from '../utils/errors.js';
import { handleCertCommand, type CertCommandOptions, type CertResult } from './cert.js';

const DAY_MS = 86_400_000;

/** Names (DNS, then IP), expiry and remaining days of the first certificate in a PEM file. */
export function certificateInfo(pem: string, now: Date = new Date()) {
  const { dnsNames, ipAddresses, notAfter, issuer } = inspectCertificate(pem);
  return {
    names: [...dnsNames, ...ipAddresses],
    issuer,
    notAfter,
    daysLeft: Math.floor((notAfter.getTime() - now.getTime()) / DAY_MS),
  };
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

/** Result of `status`, printed by `--json`. */
export interface StatusResult {
  names: string[];
  issuer: string;
  notAfter: string;
  daysLeft: number;
  renewal?: { due: boolean; reason: string; explanationURL?: string };
}

/** `status --cert <file>`: names, expiry and, with a directory, the ARI window. */
export async function handleStatusCommand(
  opts: DirectoryFlags & { cert: string },
): Promise<StatusResult> {
  const pem = readFileSync(opts.cert, 'utf8');
  const { names, issuer, notAfter, daysLeft } = certificateInfo(pem);
  heading('Certificate');
  kv('Names', names.join(', '));
  kv('Issuer', issuer);
  kv('Expires', `${notAfter.toISOString()} (${daysLeft} day(s))`);
  const result: StatusResult = { names, issuer, notAfter: notAfter.toISOString(), daysLeft };
  if (!hasDirectoryFlag(opts)) return result;
  const client = new AcmeClient(await resolveDirectoryUrl(opts));
  const { due, reason, info } = await renewalDecision(client, pem, 30);
  kv('Renewal', `${due ? 'due' : 'not due'}: ${reason}`);
  if (info?.explanationURL) kv('Explanation', info.explanationURL);
  result.renewal = {
    due,
    reason,
    ...(info?.explanationURL && { explanationURL: info.explanationURL }),
  };
  return result;
}

/** `site.crt` → `site.key`, `site.pem` → `site.key`, `site` → `site.key`. */
export function siblingKeyPath(certPath: string): string {
  const ext = extname(certPath);
  return `${ext ? certPath.slice(0, -ext.length) : certPath}.key`;
}

/** `renew --cert <file>`: re-issue for the same names when renewal is due. */
export async function handleRenewCommand(
  opts: CertCommandOptions & { cert: string; daysBefore?: number },
): Promise<{ renewed: boolean; reason: string; result?: CertResult }> {
  const client = new AcmeClient(await resolveDirectoryUrl(opts));
  const pem = readFileSync(opts.cert, 'utf8');
  const { names } = certificateInfo(pem);
  const decision = await renewalDecision(client, pem, opts.daysBefore ?? 30);
  if (!decision.due) {
    console.log(`${symbols.info} Not due: ${decision.reason}`);
    return { renewed: false, reason: decision.reason };
  }
  console.log(`${symbols.info} Renewing: ${decision.reason}`);
  // Write over the file being renewed (and its sibling .key), not <output>/<first-name>.crt:
  // otherwise --cert stays stale and the next run re-sends the same `replaces`.
  const certOpts: CertCommandOptions = {
    ...opts,
    certFile: opts.certFile ?? opts.cert,
    keyFile: opts.keyFile ?? siblingKeyPath(opts.cert),
    domain: opts.domain ?? names,
  };
  let result: CertResult;
  try {
    result = await handleCertCommand({
      ...certOpts,
      ...(decision.replaces !== undefined && { replaces: decision.replaces }),
    });
  } catch (error) {
    // RFC 9773 §5: this certificate was already replaced (a manual re-issue, a lost
    // write). The ARI hint is only an optimisation: order again without it.
    if (!(error instanceof AlreadyReplacedError)) throw error;
    console.log(`${symbols.warn} Already replaced at the CA; ordering without "replaces"`);
    result = await handleCertCommand(certOpts);
  }
  return { renewed: true, reason: decision.reason, result };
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
    throw new UsageError(
      `Unknown revocation reason "${value}"; use 0-5 or ${Object.keys(REVOCATION_REASON).join(', ')}`,
    );
  }
  return code;
}

/** `revoke --cert <file> [--reason]`: revoke with the account that issued it. */
export async function handleRevokeCommand(
  opts: DirectoryFlags & {
    cert: string;
    reason?: string;
    accountKey?: string;
    output?: string;
    keyFile?: string;
  },
): Promise<{ revoked: true }> {
  const pem = readFileSync(opts.cert, 'utf8');
  const reason = parseRevocationReason(opts.reason);
  if (opts.keyFile) {
    // RFC 8555 §7.6: signed with the certificate key, for when the account key is lost
    const certKeys = await importKeyPairPem(readFileSync(opts.keyFile, 'utf8'));
    const client = new AcmeClient(await resolveDirectoryUrl(opts));
    await new AcmeAccount(client, certKeys).revokeCertificateWithKey(pem, certKeys, reason);
    console.log(`${symbols.success} Certificate revoked with its own key`);
    return { revoked: true };
  }
  const accountKeyPath =
    opts.accountKey || join(opts.output || './certificates', 'account-key.json');
  const directoryUrl = await resolveDirectoryUrl(opts);
  const { keys, kid } = await loadAccountKey(accountKeyPath, directoryUrl);
  const account = new AcmeAccount(new AcmeClient(directoryUrl), keys, kid ? { kid } : {});
  // No account URL for this CA in the file: ask the CA (RFC 8555 §7.3.1 onlyReturnExisting).
  if (!kid) await account.findAccount();
  await account.revokeCertificate(pem, reason);
  console.log(`${symbols.success} Certificate revoked`);
  return { revoked: true };
}
