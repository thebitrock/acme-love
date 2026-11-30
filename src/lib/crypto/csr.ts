/**
 * RFC 8555 ACME Cryptographic Module - CSR Generation
 *
 * Certificate Signing Request (CSR) generation for ACME protocol.
 * Features:
 * - ECDSA P-256, P-384, P-521 support
 * - RSA 2048, 3072, 4096 bit support
 * - Subject Alternative Names (SAN)
 * - WebCrypto API based
 * - Cross-platform compatibility
 */

import {
  cryptoProvider,
  Pkcs10CertificateRequestGenerator,
  SubjectAlternativeNameExtension,
  type Pkcs10CertificateRequestCreateParamsName,
} from '@peculiar/x509';
import { asBase64Url, asPem, type Base64UrlString, type PemString } from '../types/branded.js';
import { toAcmeIdentifier } from '../utils/identifiers.js';
import { webcrypto } from 'crypto';
import { OrderError } from '../errors/acme-operation-errors.js';

/**
 * ACME Account Cryptographic Keys (RFC 8555)
 * Interface for account private/public key management
 */
export interface AcmeAccountKeyPair {
  /** Account private key for signing */
  privateKey: webcrypto.CryptoKey | Uint8Array;
  /** Account public key for verification */
  publicKey: webcrypto.CryptoKey | Uint8Array;
  /** Optional key ID from ACME server */
  keyId?: string;
}

// Node's built-in WebCrypto (always present on Node 22+)
const provider = webcrypto;

/**
 * ECDSA algorithm configuration for ACME certificates
 */
export type AcmeEcAlgorithm = {
  kind: 'ec';
  /** Elliptic curve name - P-256 recommended for most use cases */
  namedCurve: 'P-256' | 'P-384' | 'P-521';
  /** Hash algorithm - must be compatible with curve */
  hash: 'SHA-256' | 'SHA-384' | 'SHA-512';
};

/**
 * RSA algorithm configuration for ACME certificates
 */
export type AcmeRsaAlgorithm = {
  kind: 'rsa';
  /** RSA key length - 2048 minimum, 3072+ recommended */
  modulusLength: 2048 | 3072 | 4096;
  /** Hash algorithm for RSASSA-PKCS1-v1_5 */
  hash: 'SHA-256' | 'SHA-384' | 'SHA-512';
};

/**
 * Union type for all supported ACME certificate algorithms
 */
export type AcmeCertificateAlgorithm = AcmeEcAlgorithm | AcmeRsaAlgorithm;

/**
 * Crypto key pair interface for ACME operations
 */
export interface AcmeCryptoKeyPair {
  publicKey: webcrypto.CryptoKey;
  privateKey?: webcrypto.CryptoKey | undefined;
}

export interface CreateCsrResult {
  /** Raw DER bytes of CSR — pass this Buffer into your finalize() that base64url-encodes it */
  der: Buffer;
  /** PEM-encoded CSR, for logging/debugging */
  pem: string;
  /** Convenience: base64url-encoded DER, if you prefer to send string immediately */
  derBase64Url: Base64UrlString;
  /** The keyPair used (keep the private key safe; it matches the issued cert) */
  keys: AcmeCryptoKeyPair;
}

/**
 * Generate a key pair for an account or a certificate.
 *
 * The private key is always present, so the result can be passed to
 * `new AcmeAccount(client, keys)` as `AccountKeys`.
 */
export async function generateKeyPair(
  algo: AcmeCertificateAlgorithm,
): Promise<AcmeCryptoKeyPair & { privateKey: webcrypto.CryptoKey }> {
  if (algo.kind === 'ec') {
    return provider.subtle.generateKey(
      {
        name: 'ECDSA',
        namedCurve: algo.namedCurve,
      },
      true,
      ['sign', 'verify'],
    );
  }

  // RSA
  return provider.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: algo.modulusLength,
      publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      hash: algo.hash,
    },
    true,
    ['sign', 'verify'],
  );
}

/** X.520 upper bound for commonName (ub-common-name) */
const CN_MAX_LENGTH = 64;

/**
 * Creates a CSR for ACME with SAN = all provided names. IP literals become IP SANs
 * (RFC 8738 §5); DNS names are lower-cased and converted to A-labels.
 * `commonName` defaults to the first DNS name when it is at most 64 characters;
 * a longer first name, or IP addresses only, gives a SAN-only CSR (no CN).
 *
 * To finalize with a CSR built elsewhere, skip this function and pass
 * `asBase64Url(pemToBase64Url(csrPem))` (or `asBase64Url(der.toString('base64url'))`
 * for DER) to `finalize()`.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8738#section-5
 */
export async function createAcmeCsr(
  dnsNames: string[],
  algo: AcmeCertificateAlgorithm,
  commonName?: string,
  keys?: AcmeCryptoKeyPair,
): Promise<CreateCsrResult> {
  if (!dnsNames?.length) {
    throw OrderError.noIdentifiers();
  }
  // Same normalisation as the order, so the CSR names match its identifiers
  const ids = dnsNames.map(toAcmeIdentifier);

  // Bind the WebCrypto provider for @peculiar/x509 here, not at import time:
  // the package declares "sideEffects": false
  cryptoProvider.set(provider);

  // Reuse provided keys or generate new ones
  const keyPair = keys ?? (await generateKeyPair(algo));

  // CN defaults to the first name, but only when it fits the X.520 limit of
  // 64 characters; otherwise the CSR is SAN-only, which ACME CAs accept.
  // IP addresses go only into the SAN: CAs (Let's Encrypt among them) refuse an IP in the CN.
  const firstName = ids.find((id) => id.type === 'dns')?.value;
  const cn =
    commonName ??
    (firstName !== undefined && firstName.length <= CN_MAX_LENGTH ? firstName : undefined);
  const name: Pkcs10CertificateRequestCreateParamsName | undefined =
    cn === undefined ? undefined : `CN=${cn}`;

  // SAN extension: pass "dns:example.org" strings (see SubjectAlternativeNameExtension API)
  const san = new SubjectAlternativeNameExtension(
    ids.map((id) => ({ type: id.type === 'ip' ? 'ip' : 'dns', value: id.value })),
  );

  // Map our algo to signingAlgorithm for the CSR
  const signingAlgorithm =
    algo.kind === 'ec'
      ? ({ name: 'ECDSA', hash: algo.hash } as const)
      : ({ name: 'RSASSA-PKCS1-v1_5', hash: algo.hash } as const);

  // Create PKCS#10 CSR
  const csr = await Pkcs10CertificateRequestGenerator.create({
    ...(name !== undefined && { name }),
    keys: keyPair,
    signingAlgorithm,
    extensions: [san],
  });

  // Export formats
  const der = Buffer.from(csr.rawData); // DER bytes
  const pem = csr.toString('pem'); // PEM text
  const derBase64Url = asBase64Url(der.toString('base64url')); // for ACME finalize

  return { der, pem, derBase64Url, keys: keyPair };
}

/**
 * Export a private key as PKCS#8 PEM (`-----BEGIN PRIVATE KEY-----`), the format
 * web servers expect next to the certificate.
 */
export async function exportPrivateKeyPem(privateKey: webcrypto.CryptoKey): Promise<PemString> {
  const der = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', privateKey));
  const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
  return asPem(`-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`);
}
