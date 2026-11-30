import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { OrderError } from '../errors/acme-operation-errors.js';
import type { AcmeIdentifier } from '../types/order.js';

/**
 * Turn a name into an ACME identifier. An IP literal becomes `{ type: 'ip' }`
 * (RFC 8738 §3; IPv6 in RFC 5952 form); anything else is a DNS name,
 * lower-cased and converted to A-labels (`пример.рф` → `xn--e1afmkfd.xn--p1ai`).
 * An identifier object is passed through unchanged.
 *
 * @throws {OrderError} The string is neither an IP address nor a valid DNS name
 * @see https://datatracker.ietf.org/doc/html/rfc8738#section-3
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.4
 */
export function toAcmeIdentifier(entry: string | AcmeIdentifier): AcmeIdentifier {
  if (typeof entry !== 'string') return entry;
  const value = entry.trim();
  const ip = isIP(value);
  if (ip === 4) return { type: 'ip', value };
  // URL parsing gives the RFC 5952 text form: lower case, longest zero run compressed
  if (ip === 6) return { type: 'ip', value: new URL(`http://[${value}]`).hostname.slice(1, -1) };
  const ascii = domainToASCII(value.toLowerCase());
  if (!ascii) throw OrderError.invalidIdentifier(entry);
  return { type: 'dns', value: ascii };
}
