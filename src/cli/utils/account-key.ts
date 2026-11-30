import { createPrivateKey, createPublicKey, type webcrypto } from 'crypto';
import { readFileSync } from 'fs';
import {
  asAccountUrl,
  type AccountKeys,
  type AccountUrl,
  type AcmeCertificateAlgorithm,
} from '../../index.js';
import { writeFilesAtomic } from './output.js';

/** On-disk format of a CLI account key file (JWK pair plus the account URL per CA). */
interface AccountKeyFile {
  privateKey: webcrypto.JsonWebKey;
  publicKey: webcrypto.JsonWebKey;
  /** Account URL per directory URL; one key can hold accounts at several CAs. */
  accounts?: Record<string, string>;
  /** Account URL written before 3.13, without its directory. Read, never written. */
  kid?: string;
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false; // not a URL: cannot belong to this CA
  }
}

/**
 * Account URL for `directoryUrl`. A pre-3.13 `kid` has no directory, so it is
 * used only when it lives on the directory's origin (a staging account URL is
 * never sent to production).
 */
function kidFor(data: AccountKeyFile, directoryUrl: string): AccountUrl | undefined {
  const kid = data.accounts?.[directoryUrl];
  if (kid) return asAccountUrl(kid);
  return data.kid && sameOrigin(data.kid, directoryUrl) ? asAccountUrl(data.kid) : undefined;
}

/**
 * Account keys sign JWS with ES256/ES384/ES512 or RS256 (the library's signer
 * picks RS256 for every RSA key), so RSA account keys always use SHA-256.
 */
export function accountKeyAlgorithm(algo: AcmeCertificateAlgorithm): AcmeCertificateAlgorithm {
  return algo.kind === 'rsa' ? { ...algo, hash: 'SHA-256' } : algo;
}

/**
 * WebCrypto import parameters for a stored JWK (EC P-256/384/521 or RSA).
 * RSA keys are imported for RS256; `alg` is dropped because older versions
 * wrote rsa-4096 keys as RS384, which cannot sign the RS256 JWS ACME uses.
 */
function prepareImport(jwk: webcrypto.JsonWebKey): {
  jwk: webcrypto.JsonWebKey;
  params: webcrypto.EcKeyImportParams | webcrypto.RsaHashedImportParams;
} {
  if (jwk.kty === 'EC' && (jwk.crv === 'P-256' || jwk.crv === 'P-384' || jwk.crv === 'P-521')) {
    return { jwk, params: { name: 'ECDSA', namedCurve: jwk.crv } };
  }
  if (jwk.kty === 'RSA') {
    const { alg: _alg, ...rest } = jwk;
    return { jwk: rest, params: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } };
  }
  throw new Error(`Unsupported account key type: kty=${jwk.kty} crv=${jwk.crv ?? '-'}`);
}

async function importJwk(
  jwk: webcrypto.JsonWebKey,
  usage: webcrypto.KeyUsage,
): Promise<webcrypto.CryptoKey> {
  const { jwk: clean, params } = prepareImport(jwk);
  return crypto.subtle.importKey('jwk', clean, params, true, [usage]);
}

/**
 * Load an account key file written by {@link saveAccountKey}, whatever its
 * algorithm, with the account URL registered at `directoryUrl` (if any).
 */
export async function loadAccountKey(
  path: string,
  directoryUrl: string,
): Promise<{ keys: AccountKeys; kid?: AccountUrl }> {
  const data = JSON.parse(readFileSync(path, 'utf-8')) as AccountKeyFile;
  const privateKey = await importJwk(data.privateKey, 'sign');
  const publicKey = await importJwk(data.publicKey, 'verify');
  const kid = kidFor(data, directoryUrl);
  return { keys: { privateKey, publicKey }, ...(kid ? { kid } : {}) };
}

/** Write an account key pair as JWK JSON, readable by the owner only. */
export async function saveAccountKey(path: string, keys: AccountKeys): Promise<void> {
  const data: AccountKeyFile = {
    privateKey: await crypto.subtle.exportKey('jwk', keys.privateKey),
    publicKey: await crypto.subtle.exportKey('jwk', keys.publicKey),
  };
  writeFilesAtomic([{ path, data: JSON.stringify(data, null, 2), mode: 0o600 }]);
}

/**
 * Key pair from a PEM private key (PKCS#8, SEC1 or PKCS#1), for example a
 * certificate key written by `cert`. The public key is derived from it.
 */
export async function importKeyPairPem(pem: string): Promise<AccountKeys> {
  const key = createPrivateKey(pem);
  const privateJwk = key.export({ format: 'jwk' }) as webcrypto.JsonWebKey;
  const publicJwk = createPublicKey(key).export({ format: 'jwk' }) as webcrypto.JsonWebKey;
  return {
    privateKey: await importJwk(privateJwk, 'sign'),
    publicKey: await importJwk(publicJwk, 'verify'),
  };
}

/** Record the account URL at `directoryUrl` in an existing account key file. */
export function saveAccountKid(path: string, kid: string, directoryUrl: string): void {
  const data = JSON.parse(readFileSync(path, 'utf-8')) as AccountKeyFile;
  data.accounts = { ...data.accounts, [directoryUrl]: kid };
  writeFilesAtomic([{ path, data: JSON.stringify(data, null, 2), mode: 0o600 }]);
}
