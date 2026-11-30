import { createHash, webcrypto } from 'node:crypto';
import {
  BasicConstraintsExtension,
  Extension,
  SubjectAlternativeNameExtension,
  X509CertificateGenerator,
  cryptoProvider,
} from '@peculiar/x509';
import type { AcmeIdentifier } from '../types/order.js';
import { asPem, type PemString } from '../types/branded.js';
import { exportPrivateKeyPem } from './csr.js';

/** id-pe-acmeIdentifier (RFC 8737 §6.1) */
export const ACME_IDENTIFIER_OID = '1.3.6.1.5.5.7.1.31';

/** Validation certificate for TLS-ALPN-01, as PEM. */
export interface TlsAlpn01Certificate {
  certificate: PemString;
  privateKey: PemString;
}

const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const;

/**
 * Self-signed certificate to serve on port 443 with ALPN `acme-tls/1`: one SAN
 * (the identifier being validated) and the critical acmeIdentifier extension
 * holding SHA-256 of the key authorization as a DER OCTET STRING.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8737#section-3
 */
export async function createTlsAlpn01Certificate(
  identifier: AcmeIdentifier,
  keyAuthorization: string,
): Promise<TlsAlpn01Certificate> {
  cryptoProvider.set(webcrypto);
  const keys = (await webcrypto.subtle.generateKey(ALG, true, [
    'sign',
    'verify',
  ])) as webcrypto.CryptoKeyPair;
  const digest = createHash('sha256').update(keyAuthorization).digest();
  // OCTET STRING, length 32, then the digest
  const extnValue = Buffer.concat([Buffer.from([0x04, 0x20]), digest]);
  const now = Date.now();
  const cert = await X509CertificateGenerator.createSelfSigned({
    serialNumber: createHash('sha256')
      .update(`${now}${keyAuthorization}`)
      .digest('hex')
      .slice(0, 16),
    name: '',
    notBefore: new Date(now - 3_600_000),
    notAfter: new Date(now + 7 * 86_400_000),
    keys,
    signingAlgorithm: ALG,
    extensions: [
      new SubjectAlternativeNameExtension([
        { type: identifier.type === 'ip' ? 'ip' : 'dns', value: identifier.value },
      ]),
      new BasicConstraintsExtension(false),
      new Extension(ACME_IDENTIFIER_OID, true, extnValue),
    ],
  });
  return {
    certificate: asPem(cert.toString('pem')),
    privateKey: await exportPrivateKeyPem(keys.privateKey),
  };
}
