import { X509Certificate } from 'node:crypto';
import { asPem, type PemString } from '../types/branded.js';
import { certificateId } from './renewal-info.js';
import { isRenewalInfoError } from '../errors/acme-operation-errors.js';
import { toAcmeIdentifier } from '../utils/identifiers.js';

/** Fields of a certificate, as returned by {@link inspectCertificate}. */
export interface CertificateInfo {
  /** Subject DN, for example `CN=example.com` */
  subject: string;
  /** Issuer DN, for example `C=US, O=Let's Encrypt, CN=R10` */
  issuer: string;
  /** Common name of the issuer, if it has one */
  issuerCommonName?: string;
  /** DNS names from the subjectAltName extension */
  dnsNames: string[];
  /** IP addresses from the subjectAltName extension */
  ipAddresses: string[];
  /** Serial number, upper-case hex */
  serialNumber: string;
  notBefore: Date;
  notAfter: Date;
  /** ARI certificate identifier (RFC 9773 §4.1); absent without an Authority Key Identifier */
  certificateId?: string;
}

const BEGIN = '-----BEGIN CERTIFICATE-----';
const END = '-----END CERTIFICATE-----';

/** Split a PEM chain into its certificates, leaf first. */
export function splitPemChain(pem: string): PemString[] {
  const certs: PemString[] = [];
  let from = 0;
  for (;;) {
    const start = pem.indexOf(BEGIN, from);
    const end = start === -1 ? -1 : pem.indexOf(END, start);
    if (end === -1) break;
    certs.push(asPem(`${pem.slice(start, end + END.length)}\n`));
    from = end + END.length;
  }
  return certs;
}

/**
 * Node prints a DN one attribute per line; join it the way people write it.
 * An empty DN (a SAN-only certificate, such as a Let's Encrypt short-lived one)
 * comes back from Node as `undefined`.
 */
function dn(value: string | undefined): string {
  return (value ?? '').split('\n').join(', ');
}

/** Read the subject, issuer, names, serial, validity and ARI id of the first certificate in `pem`. */
export function inspectCertificate(pem: string): CertificateInfo {
  const cert = new X509Certificate(pem);
  const altNames = (cert.subjectAltName ?? '').split(', ');
  const issuerCn = (cert.issuer ?? '')
    .split('\n')
    .find((line) => line.startsWith('CN='))
    ?.slice(3);
  let id: string | undefined;
  try {
    id = certificateId(pem);
  } catch (error) {
    // No Authority Key Identifier: the certificate simply has no ARI id
    if (!isRenewalInfoError(error)) throw error;
  }
  return {
    subject: dn(cert.subject),
    issuer: dn(cert.issuer),
    ...(issuerCn !== undefined && { issuerCommonName: issuerCn }),
    dnsNames: altNames.filter((n) => n.startsWith('DNS:')).map((n) => n.slice(4)),
    // Node prints IPv6 uncompressed and upper-case; give the RFC 5952 form
    ipAddresses: altNames
      .filter((n) => n.startsWith('IP Address:'))
      .map((n) => toAcmeIdentifier(n.slice(11)).value),
    serialNumber: cert.serialNumber.toUpperCase(),
    notBefore: new Date(cert.validFrom),
    notAfter: new Date(cert.validTo),
    ...(id !== undefined && { certificateId: id }),
  };
}
