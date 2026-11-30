import { createPrivateKey, createPublicKey, type webcrypto } from 'crypto';
import { chmodSync, readFileSync, writeFileSync } from 'fs';
import type { AccountKeys, AcmeCertificateAlgorithm } from '../../index.js';

/** On-disk format of a CLI account key file (JWK pair plus the account URL once registered). */
interface AccountKeyFile {
  privateKey: webcrypto.JsonWebKey;
  publicKey: webcrypto.JsonWebKey;
  kid?: string;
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

/** Load an account key file written by {@link saveAccountKey}, whatever its algorithm. */
export async function loadAccountKey(path: string): Promise<{ keys: AccountKeys; kid?: string }> {
  const data = JSON.parse(readFileSync(path, 'utf-8')) as AccountKeyFile;
  const privateKey = await importJwk(data.privateKey, 'sign');
  const publicKey = await importJwk(data.publicKey, 'verify');
  return { keys: { privateKey, publicKey }, ...(data.kid ? { kid: data.kid } : {}) };
}

/** Write an account key pair as JWK JSON, readable by the owner only. */
export async function saveAccountKey(path: string, keys: AccountKeys): Promise<void> {
  const data: AccountKeyFile = {
    privateKey: await crypto.subtle.exportKey('jwk', keys.privateKey),
    publicKey: await crypto.subtle.exportKey('jwk', keys.publicKey),
  };
  writeFileSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
  chmodSync(path, 0o600);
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

/** Record the account URL in an existing account key file. */
export function saveAccountKid(path: string, kid: string): void {
  const data = JSON.parse(readFileSync(path, 'utf-8')) as AccountKeyFile;
  data.kid = kid;
  writeFileSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
  chmodSync(path, 0o600);
}
