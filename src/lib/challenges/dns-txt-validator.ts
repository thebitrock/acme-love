/**
 * RFC 8555 ACME DNS-01 Challenge Validator
 *
 * DNS TXT record validation for ACME challenges according to RFC 8555 Section 8.4.
 * Features:
 * - Authoritative DNS server queries
 * - Zone discovery with NS resolution
 * - Multiple TXT record handling
 * - Base64url validation for challenge tokens
 * - Comprehensive error reporting
 */

import { resolveTxt, resolveNs, resolve4, resolve6, Resolver } from 'dns/promises';

/**
 * Result of DNS-01 challenge validation
 */
export interface AcmeDnsValidationResult {
  /** Validation success status */
  ok: boolean;
  /** Matched challenge value from TXT record */
  matched?: string;
  /** All normalized TXT values found */
  allValues: string[];
  /** Validation failure reasons */
  reasons?: string[];
  /** Discovered authoritative zone */
  zone?: string | null;
  /** Authoritative nameserver hostnames */
  nsHosts?: string[];
  /** Resolved nameserver IP addresses */
  nsIPs?: string[];
}

/**
 * Normalize DNS TXT record fragments
 *
 * DNS TXT records can be split into multiple fragments that need concatenation.
 * RFC 1035 specifies that strings in TXT records should be concatenated.
 */
export function normalizeTxtFragments(fragments: ReadonlyArray<string>): string {
  return fragments.join('');
}

/**
 * Validate base64url challenge token format
 *
 * ACME challenge tokens are 32-byte SHA-256 hashes encoded as 43-character
 * base64url strings without padding (RFC 8555 Section 8.1).
 */
export function isValidAcmeChallengeToken(token: string): boolean {
  // 32 bytes SHA-256 -> 43 characters base64url without '='
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

/** Soft check for decodability and length of 32 bytes after base64url */
export function canDecodeTo32Bytes(base64urlNoPad: string): boolean {
  let t = base64urlNoPad.replace(/-/g, '+').replace(/_/g, '/');
  // add padding to multiple of 4
  while (t.length % 4 !== 0) t += '=';
  try {
    const buf = Buffer.from(t, 'base64');
    return buf.length === 32;
  } catch {
    return false;
  }
}

/**
 * Validate an array of TXT records, as from dns.resolveTxt(name)
 * If expected is provided, success is considered when at least one value matches.
 */
export function validateAcmeTxtSet(
  records: ReadonlyArray<ReadonlyArray<string>>,
  expected?: string,
): AcmeDnsValidationResult {
  const allValues = records.map(normalizeTxtFragments);

  const reasons: string[] = [];
  let matched: string | undefined;

  for (const val of allValues) {
    // shape
    if (!isValidAcmeChallengeToken(val)) {
      reasons.push(`'${val}' doesn't look like base64url(sha256) without padding, length 43`);
      continue;
    }
    // decodability
    if (!canDecodeTo32Bytes(val)) {
      reasons.push(`'${val}' doesn't decode to 32 bytes`);
      continue;
    }
    // exact match if expected provided
    if (expected && val !== expected) {
      reasons.push(`'${val}' doesn't match the expected value`);
      continue;
    }

    matched = val;
    return { ok: true, matched, allValues };
  }

  if (!expected) {
    const candidate = allValues.find((v) => isValidAcmeChallengeToken(v) && canDecodeTo32Bytes(v));
    if (candidate) {
      return { ok: true, matched: candidate, allValues };
    }
  }

  return { ok: false, allValues, reasons };
}

/** Return the zone name that actually has NS records (walk labels to the right) */
export async function findZoneWithNs(fqdn: string): Promise<string | null> {
  // Ensure no trailing dot normalization issues
  const name = fqdn.replace(/\.$/, '');
  const parts = name.split('.');
  for (let i = 0; i < parts.length; i++) {
    const candidate = parts.slice(i).join('.');
    try {
      const ns = await resolveNs(candidate);
      if (ns && ns.length > 0) return candidate;
    } catch {
      // keep walking up
    }
  }
  return null;
}

/** Resolve NS hostnames to a list of unique IPs (A and AAAA) */
export async function resolveNsToIPs(nsHosts: string[]): Promise<string[]> {
  const ips = new Set<string>();
  await Promise.all(
    nsHosts.map(async (ns) => {
      try {
        const [v4, v6] = await Promise.allSettled([resolve4(ns), resolve6(ns)]);
        if (v4.status === 'fulfilled') v4.value.forEach((ip) => ips.add(ip));
        if (v6.status === 'fulfilled') v6.value.forEach((ip) => ips.add(ip));
      } catch {
        // ignore per-host errors
      }
    }),
  );
  return Array.from(ips);
}

export interface AuthoritativeOptions {
  /** Follow a CNAME at the name to its target's TXT record (default true, up to 3 hops) */
  followCname?: boolean;
  timeoutMs?: number; // per DNS query timeout
}

/** CNAME hops followed from `_acme-challenge.<domain>` (acme-dns needs one). */
const MAX_CNAME_HOPS = 3;

type Authoritative = Pick<AcmeDnsValidationResult, 'zone' | 'nsHosts' | 'nsIPs'>;

/** A resolver pinned to the authoritative servers of the zone holding `name`, or why not. */
async function authoritativeFor(
  name: string,
): Promise<{ resolver: Resolver; info: Authoritative } | { reason: string; info: Authoritative }> {
  const zone = await findZoneWithNs(name);
  if (!zone) {
    return {
      reason: `Failed to find zone with NS for ${name}`,
      info: { zone: null, nsHosts: [], nsIPs: [] },
    };
  }
  let nsHosts: string[];
  try {
    nsHosts = await resolveNs(zone);
  } catch (e) {
    return {
      reason: `Failed to resolve NS for ${zone}: ${String(e)}`,
      info: { zone, nsHosts: [], nsIPs: [] },
    };
  }
  const nsIPs = await resolveNsToIPs(nsHosts);
  if (nsIPs.length === 0) {
    return {
      reason: `No IPs for NS of ${zone} (hosts: ${nsHosts.join(', ')})`,
      info: { zone, nsHosts, nsIPs: [] },
    };
  }
  const resolver = new Resolver();
  resolver.setServers(nsIPs);
  return { resolver, info: { zone, nsHosts, nsIPs } };
}

/**
 * Resolves and validates _acme-challenge.<domain> at authoritative name servers.
 * When the name has no TXT record but is a CNAME (for example delegated to
 * acme-dns), the target is checked at its own authoritative servers, as the CA
 * does (RFC 8555 §8.4), up to {@link MAX_CNAME_HOPS} hops.
 * @param domain example.org (without _acme-challenge.)
 * @param expected optional — exact expected TXT value (43 characters base64url)
 * @param opts authoritative resolver options
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-8.4
 */
export async function resolveAndValidateAcmeTxtAuthoritative(
  domain: string,
  expected?: string,
  opts: AuthoritativeOptions = {},
): Promise<AcmeDnsValidationResult> {
  const { timeoutMs = 4000, followCname = true } = opts;
  const runWithTimeout = <T>(p: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error(`DNS query timeout after ${timeoutMs} ms`)),
        timeoutMs,
      );
      p.then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e: unknown) => {
          clearTimeout(t);
          reject(e);
        },
      );
    });

  let name = domain.replace(/\.$/, '');
  for (let hop = 0; ; hop++) {
    const auth = await authoritativeFor(name);
    if ('reason' in auth) return { ok: false, allValues: [], reasons: [auth.reason], ...auth.info };
    let records: string[][] = [];
    let txtError: unknown;
    try {
      records = await runWithTimeout(auth.resolver.resolveTxt(name));
    } catch (e) {
      txtError = e;
    }
    if (records.length === 0 && followCname && hop < MAX_CNAME_HOPS) {
      const target = await runWithTimeout(auth.resolver.resolveCname(name)).then(
        (c) => c[0],
        () => undefined, // not a CNAME either: report the TXT result below
      );
      if (target) {
        name = target.replace(/\.$/, '');
        continue;
      }
    }
    if (txtError !== undefined) {
      return {
        ok: false,
        allValues: [],
        reasons: [
          `Failed to resolve TXT at authoritative servers for ${name}: ${String(txtError)}`,
        ],
        ...auth.info,
      };
    }
    return { ...validateAcmeTxtSet(records, expected), ...auth.info };
  }
}

/**
 * Convenience: system resolver (non-authoritative). Kept for parity/testing.
 */
export async function resolveAndValidateAcmeTxt(
  domain: string,
  expected?: string,
): Promise<AcmeDnsValidationResult> {
  const name = `_acme-challenge.${domain}`.replace(/\.$/, '');
  try {
    const records = await resolveTxt(name);
    return validateAcmeTxtSet(records, expected);
  } catch (e) {
    return {
      ok: false,
      allValues: [],
      reasons: [`Failed to resolve TXT for ${name}: ${String(e)}`],
    };
  }
}
