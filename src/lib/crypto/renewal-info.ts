import { AuthorityKeyIdentifierExtension, X509Certificate } from '@peculiar/x509';
import { RenewalInfoError } from '../errors/acme-operation-errors.js';

/**
 * ARI certificate identifier: `base64url(AKI keyIdentifier) "." base64url(serial)`,
 * where the serial is the content of its DER INTEGER (keeps the leading zero
 * byte of a serial whose high bit is set). Used in the renewalInfo URL and as
 * the `replaces` value of a new order.
 *
 * @param certPem - The certificate (PEM; for a chain, the first certificate is used)
 * @see https://datatracker.ietf.org/doc/html/rfc9773#section-4.1
 */
export function certificateId(certPem: string): string {
  const cert = new X509Certificate(certPem);
  const keyId = cert.getExtension(AuthorityKeyIdentifierExtension)?.keyId;
  if (!keyId) {
    throw RenewalInfoError.noAuthorityKeyIdentifier();
  }
  // X509Certificate.serialNumber drops the DER sign byte; put it back
  let serial = Buffer.from(
    cert.serialNumber.length % 2 ? `0${cert.serialNumber}` : cert.serialNumber,
    'hex',
  );
  if ((serial[0] ?? 0) & 0x80) {
    serial = Buffer.concat([Buffer.from([0]), serial]);
  }
  return `${Buffer.from(keyId, 'hex').toString('base64url')}.${serial.toString('base64url')}`;
}
