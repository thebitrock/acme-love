import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as jose from 'jose';
import { detectJwsAlgorithm } from '../../src/lib/core/acme-request-signer.js';
import { generateKeyPair } from '../../src/lib/crypto/csr.js';
import {
  accountKeyAlgorithm,
  loadAccountKey,
  saveAccountKey,
  saveAccountKid,
} from '../../src/cli/utils/account-key.js';
import { parseAlgorithm } from '../../src/cli/utils/algorithms.js';

const ALGOS = ['ec-p256', 'ec-p384', 'ec-p521', 'rsa-2048', 'rsa-3072', 'rsa-4096'];

/** Sign a JWS the way AcmeRequestSigner does and verify it with the loaded public key. */
async function signAndVerify(keys: { privateKey: any; publicKey: any }) {
  const alg = await detectJwsAlgorithm(keys.publicKey);
  const jws = await new jose.FlattenedSign(new TextEncoder().encode('{"hello":"acme"}'))
    .setProtectedHeader({ alg, url: 'https://acme.test/new-order', nonce: 'n' })
    .sign(keys.privateKey);
  const { payload } = await jose.flattenedVerify(jws, keys.publicKey);
  return { alg, payload: new TextDecoder().decode(payload) };
}

const DIR = 'https://acme.test/dir';

describe('CLI account key files', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'acme-love-key-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(ALGOS)(
    '%s: create, save, load and sign a JWS',
    async (code) => {
      const path = join(dir, 'account-key.json');
      const kp = await generateKeyPair(accountKeyAlgorithm(parseAlgorithm(code)));
      await saveAccountKey(path, { privateKey: kp.privateKey!, publicKey: kp.publicKey! });

      const loaded = await loadAccountKey(path, DIR);
      const { payload } = await signAndVerify(loaded.keys);

      expect(payload).toBe('{"hello":"acme"}');
      expect(loaded.kid).toBeUndefined();
      if (process.platform !== 'win32') {
        expect(statSync(path).mode & 0o777).toBe(0o600);
      }
    },
    60_000,
  );

  it('keeps the account URL saved after registration', async () => {
    const path = join(dir, 'account-key.json');
    const kp = await generateKeyPair(parseAlgorithm('ec-p384'));
    await saveAccountKey(path, { privateKey: kp.privateKey!, publicKey: kp.publicKey! });
    saveAccountKid(path, 'https://acme.test/acct/42', DIR);

    const loaded = await loadAccountKey(path, DIR);
    expect(loaded.kid).toBe('https://acme.test/acct/42');
  });

  it('keeps one account URL per CA and never sends one CA the URL of another (#128)', async () => {
    const path = join(dir, 'account-key.json');
    const kp = await generateKeyPair(parseAlgorithm('ec-p256'));
    await saveAccountKey(path, { privateKey: kp.privateKey!, publicKey: kp.publicKey! });
    const STAGING = 'https://staging.test/dir';
    saveAccountKid(path, 'https://staging.test/acct/1', STAGING);
    expect((await loadAccountKey(path, DIR)).kid).toBeUndefined();
    saveAccountKid(path, 'https://acme.test/acct/42', DIR);
    expect((await loadAccountKey(path, STAGING)).kid).toBe('https://staging.test/acct/1');
    expect((await loadAccountKey(path, DIR)).kid).toBe('https://acme.test/acct/42');
  });

  it('uses a pre-3.13 kid only on its own origin', async () => {
    const path = join(dir, 'account-key.json');
    const kp = await generateKeyPair(parseAlgorithm('ec-p256'));
    const privateKey = await crypto.subtle.exportKey('jwk', kp.privateKey!);
    const publicKey = await crypto.subtle.exportKey('jwk', kp.publicKey!);
    writeFileSync(path, JSON.stringify({ privateKey, publicKey, kid: 'https://acme.test/acct/7' }));
    expect((await loadAccountKey(path, DIR)).kid).toBe('https://acme.test/acct/7');
    expect((await loadAccountKey(path, 'https://other.test/dir')).kid).toBeUndefined();
  });

  it('loads an RSA key file written with alg RS384 by older versions', async () => {
    const path = join(dir, 'account-key.json');
    const kp = await generateKeyPair(parseAlgorithm('rsa-4096'));
    const privateKey = await crypto.subtle.exportKey('jwk', kp.privateKey!);
    const publicKey = await crypto.subtle.exportKey('jwk', kp.publicKey!);
    expect(publicKey.alg).toBe('RS384');
    writeFileSync(path, JSON.stringify({ privateKey, publicKey }));

    const loaded = await loadAccountKey(path, DIR);
    const { alg } = await signAndVerify(loaded.keys);
    expect(alg).toBe('RS256');
    expect(JSON.parse(readFileSync(path, 'utf-8')).publicKey.alg).toBe('RS384');
  }, 60_000);

  it('rejects an unsupported key type with a clear error', async () => {
    const path = join(dir, 'account-key.json');
    writeFileSync(path, JSON.stringify({ privateKey: { kty: 'OKP' }, publicKey: { kty: 'OKP' } }));
    await expect(loadAccountKey(path, DIR)).rejects.toThrow('Unsupported account key type');
  });
});
