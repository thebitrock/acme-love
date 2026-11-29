import { describe, it, expect, jest } from '@jest/globals';
import * as jose from 'jose';
import { AcmeClient } from '../../src/lib/core/acme-client.js';
import { AcmeAccount } from '../../src/lib/core/acme-account.js';
import { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import { generateKeyPair } from '../../src/lib/crypto/csr.js';

// Pebble's test key for kid-1 (test/config/pebble-config-external-account-bindings.json)
const EAB = {
  kid: 'kid-1',
  hmacKey: 'zWNDZM6eQGHWpSRTPal5eIUYFTu7EajVIoguysqZ9wG44nMEtx3MUAsUDkMTQ12W',
};
const NEW_ACCOUNT = 'https://acme.test/acme/new-account';

async function makeKeys() {
  const kp = await generateKeyPair({ kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' });
  return { privateKey: kp.privateKey!, publicKey: kp.publicKey! };
}

describe('External Account Binding (RFC 8555 §7.3.4)', () => {
  it('is a flattened JWS object, HMAC-SHA256 over the account JWK', async () => {
    const keys = await makeKeys();
    const signer = new AcmeRequestSigner(new AcmeClient('https://acme.test/dir'), keys, {});

    const jws = await signer.createExternalAccountBindingJws(EAB, NEW_ACCOUNT);

    expect(Object.keys(jws).sort()).toEqual(['payload', 'protected', 'signature']);
    const { payload, protectedHeader } = await jose.flattenedVerify(
      jws,
      jose.base64url.decode(EAB.hmacKey),
    );
    expect(protectedHeader).toEqual({ alg: 'HS256', kid: 'kid-1', url: NEW_ACCOUNT });
    expect(JSON.parse(new TextDecoder().decode(payload))).toEqual(
      await jose.exportJWK(keys.publicKey),
    );
  });

  it('fails verification with another HMAC key', async () => {
    const signer = new AcmeRequestSigner(
      new AcmeClient('https://acme.test/dir'),
      await makeKeys(),
      {},
    );
    const jws = await signer.createExternalAccountBindingJws(EAB, NEW_ACCOUNT);
    const otherKey = jose.base64url.decode(
      'b10lLJs8l1GPIzsLP0s6pMt8O0XVGnfTaCeROxQM0BIt2XrJMDHJZBM5NuQmQJQH',
    );
    await expect(jose.flattenedVerify(jws, otherKey)).rejects.toThrow();
  });

  it('register() sends the binding as an object in the newAccount payload', async () => {
    const keys = await makeKeys();
    const client = new AcmeClient('https://acme.test/dir');
    const signer = new AcmeRequestSigner(client, keys, {});
    jest.spyOn(signer, 'getDirectory').mockResolvedValue({ newAccount: NEW_ACCOUNT } as any);
    const signedPost = jest.spyOn(signer, 'signedPost').mockResolvedValue({
      statusCode: 201,
      headers: { location: 'https://acme.test/acme/acct/1' },
      body: { status: 'valid' },
    } as any);
    jest.spyOn(client, 'getDirectory').mockResolvedValue({ newAccount: NEW_ACCOUNT } as any);

    const account = new AcmeAccount(client, keys, { externalAccountBinding: EAB, _signer: signer });
    await account.register({ contact: ['mailto:a@example.com'], termsOfServiceAgreed: true });

    const [url, payload] = signedPost.mock.calls[0]!;
    expect(url).toBe(NEW_ACCOUNT);
    const eab = (payload as any).externalAccountBinding;
    expect(typeof eab).toBe('object');
    const { protectedHeader } = await jose.flattenedVerify(eab, jose.base64url.decode(EAB.hmacKey));
    expect(protectedHeader?.url).toBe(NEW_ACCOUNT);
  });
});
