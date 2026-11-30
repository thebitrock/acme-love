import { asAccountUrl } from '../../src/lib/types/branded.js';
import { describe, it, expect, jest } from '@jest/globals';
import * as jose from 'jose';
import type { webcrypto } from 'crypto';
import {
  AcmeAccount,
  AccountDoesNotExistError,
  AccountError,
  type AccountKeys,
} from '../../src/index.js';
import type { AcmeClient } from '../../src/lib/core/acme-client.js';

type AnyFn = (...args: any[]) => any;
const CA = 'https://ca.test';
const ACCT = asAccountUrl(`${CA}/acct/1`);
const DIR = {
  newNonce: `${CA}/nonce`,
  newAccount: `${CA}/new-acct`,
  newOrder: `${CA}/new-order`,
  revokeCert: `${CA}/revoke`,
  keyChange: `${CA}/key-change`,
};

async function keyPair(alg: string): Promise<AccountKeys> {
  const k = await jose.generateKeyPair(alg, { extractable: true });
  return {
    privateKey: k.privateKey as webcrypto.CryptoKey,
    publicKey: k.publicKey as webcrypto.CryptoKey,
  };
}

type Reply = { statusCode: number; headers?: Record<string, string>; body?: unknown };

/** A fake CA: records every JWS and answers by URL. */
function fakeCa(replies: Record<string, Reply> = {}) {
  const posts: { url: string; jws: jose.FlattenedJWS }[] = [];
  let n = 0;
  const post = jest.fn<AnyFn>(async (url: string, jws: jose.FlattenedJWS) => {
    posts.push({ url, jws });
    const r = replies[url] ?? { statusCode: 200, body: {} };
    return { statusCode: r.statusCode, headers: r.headers ?? {}, body: r.body ?? {} };
  });
  const head = jest.fn<AnyFn>(async () => ({
    statusCode: 200,
    headers: { 'replay-nonce': `nonce-${++n}` },
    body: '',
  }));
  const client = {
    directoryUrl: `${CA}/dir`,
    getDirectory: async () => DIR,
    getHttp: () => ({ post, head }),
    getDefaultNonceOptions: () => ({}),
  } as unknown as AcmeClient;
  return { client, posts };
}

const header = (jws: jose.FlattenedJWS) =>
  JSON.parse(Buffer.from(jws.protected as string, 'base64url').toString());
const payload = (jws: jose.FlattenedJWS) =>
  jws.payload ? JSON.parse(Buffer.from(jws.payload, 'base64url').toString()) : null;

describe('rolloverKey (RFC 8555 §7.3.5)', () => {
  it('sends a nested JWS, then signs every later request and key authorization with the new key', async () => {
    const oldKeys = await keyPair('ES256');
    const newKeys = await keyPair('RS256'); // a different algorithm: stale caches would break
    const { client, posts } = fakeCa();
    const account = new AcmeAccount(client, oldKeys, { kid: ACCT });

    await account.rolloverKey(newKeys);
    await account.getAccount();

    const [change, after] = posts;
    // outer: old key, kid
    await jose.flattenedVerify(change!.jws, oldKeys.publicKey);
    expect(header(change!.jws)).toMatchObject({ alg: 'ES256', kid: ACCT, url: DIR.keyChange });
    // inner: new key, jwk, no nonce/kid, same url
    const inner = payload(change!.jws) as jose.FlattenedJWS;
    await jose.flattenedVerify(inner, newKeys.publicKey);
    const innerHeader = header(inner);
    expect(innerHeader).toMatchObject({ alg: 'RS256', url: DIR.keyChange });
    expect(innerHeader.jwk).toEqual(await jose.exportJWK(newKeys.publicKey));
    expect(innerHeader).not.toHaveProperty('nonce');
    expect(innerHeader).not.toHaveProperty('kid');
    expect(payload(inner)).toEqual({
      account: ACCT,
      oldKey: await jose.exportJWK(oldKeys.publicKey),
    });

    // next request: new key and its algorithm
    await jose.flattenedVerify(after!.jws, newKeys.publicKey);
    expect(header(after!.jws)).toMatchObject({ alg: 'RS256', kid: ACCT });
    expect(account.keys).toBe(newKeys);
    const thumb = await jose.calculateJwkThumbprint(await jose.exportJWK(newKeys.publicKey));
    expect(await account.keyAuthorization('tok')).toBe(`tok.${thumb}`);
  });

  it('keeps the old key when the server rejects the change', async () => {
    const oldKeys = await keyPair('ES256');
    const { client, posts } = fakeCa({
      [DIR.keyChange]: {
        statusCode: 409,
        headers: { location: `${CA}/acct/2` },
        body: { type: 'urn:ietf:params:acme:error:malformed', detail: 'key in use' },
      },
    });
    const account = new AcmeAccount(client, oldKeys, { kid: ACCT });
    await expect(account.rolloverKey(await keyPair('ES256'))).rejects.toThrow(/key in use/);
    await account.getAccount();
    await jose.flattenedVerify(posts[1]!.jws, oldKeys.publicKey);
    expect(account.keys).toBe(oldKeys);
  });

  it('requires a registered account', async () => {
    const { client } = fakeCa();
    await expect(
      new AcmeAccount(client, await keyPair('ES256')).rolloverKey(await keyPair('ES256')),
    ).rejects.toThrow(AccountError);
  });
});

describe('findAccount (RFC 8555 §7.3.1)', () => {
  it('asks with onlyReturnExisting and the jwk, and keeps the returned kid', async () => {
    const { client, posts } = fakeCa({
      [DIR.newAccount]: { statusCode: 200, headers: { location: ACCT }, body: { status: 'valid' } },
    });
    const account = new AcmeAccount(client, await keyPair('ES256'));
    const found = await account.findAccount();
    expect(found).toEqual({ accountUrl: ACCT, account: { status: 'valid' } });
    expect(payload(posts[0]!.jws)).toEqual({ onlyReturnExisting: true });
    expect(header(posts[0]!.jws)).toHaveProperty('jwk');
    expect(account.kid).toBe(ACCT);
    await account.getAccount();
    expect(header(posts[1]!.jws).kid).toBe(ACCT);
  });

  it('maps accountDoesNotExist to AccountDoesNotExistError', async () => {
    const { client } = fakeCa({
      [DIR.newAccount]: {
        statusCode: 400,
        body: { type: 'urn:ietf:params:acme:error:accountDoesNotExist', detail: 'no account' },
      },
    });
    const account = new AcmeAccount(client, await keyPair('ES256'));
    await expect(account.findAccount()).rejects.toBeInstanceOf(AccountDoesNotExistError);
    expect(account.kid).toBeUndefined();
  });

  it('rejects a response without a Location header', async () => {
    const { client } = fakeCa({ [DIR.newAccount]: { statusCode: 200, body: {} } });
    await expect(new AcmeAccount(client, await keyPair('ES256')).findAccount()).rejects.toThrow(
      AccountError,
    );
  });
});

describe('contact, deactivation and authorization deactivation', () => {
  it('register sends no contact field when none is given', async () => {
    const { client, posts } = fakeCa({
      [DIR.newAccount]: { statusCode: 201, headers: { location: ACCT } },
    });
    await new AcmeAccount(client, await keyPair('ES256')).register({ termsOfServiceAgreed: true });
    expect(payload(posts[0]!.jws)).toEqual({ termsOfServiceAgreed: true });
  });

  it('updateAccount replaces the contacts; an empty list clears them', async () => {
    const { client, posts } = fakeCa();
    const account = new AcmeAccount(client, await keyPair('ES256'), { kid: ACCT });
    await account.updateAccount({ contact: ['a@b.test', 'mailto:c@d.test'] });
    await account.updateAccount({ contact: [] });
    expect(posts.map((p) => [p.url, payload(p.jws)])).toEqual([
      [ACCT, { contact: ['mailto:a@b.test', 'mailto:c@d.test'] }],
      [ACCT, { contact: [] }],
    ]);
  });

  it('deactivate posts status deactivated to the account URL', async () => {
    const { client, posts } = fakeCa({
      [ACCT]: { statusCode: 200, body: { status: 'deactivated' } },
    });
    const account = new AcmeAccount(client, await keyPair('ES256'), { kid: ACCT });
    expect(await account.deactivate()).toEqual({ status: 'deactivated' });
    expect(payload(posts[0]!.jws)).toEqual({ status: 'deactivated' });
  });

  it('updateAccount and deactivate require a registered account', async () => {
    const { client } = fakeCa();
    const account = new AcmeAccount(client, await keyPair('ES256'));
    await expect(account.deactivate()).rejects.toThrow(AccountError);
    await expect(account.updateAccount({ contact: [] })).rejects.toThrow(AccountError);
  });

  it('deactivateAuthorization posts status deactivated to the authorization', async () => {
    const authz = `${CA}/authz/1`;
    const { client, posts } = fakeCa({
      [authz]: { statusCode: 200, body: { status: 'deactivated' } },
    });
    const account = new AcmeAccount(client, await keyPair('ES256'), { kid: ACCT });
    expect(await account.deactivateAuthorization(authz)).toEqual({ status: 'deactivated' });
    expect(posts[0]).toMatchObject({ url: authz });
    expect(payload(posts[0]!.jws)).toEqual({ status: 'deactivated' });
  });
});

describe('revokeCertificateWithKey (RFC 8555 §7.6)', () => {
  it('signs with the certificate key and its jwk, not the account kid', async () => {
    const certKeys = await keyPair('ES384');
    const { client, posts } = fakeCa();
    const account = new AcmeAccount(client, await keyPair('ES256'), { kid: ACCT });
    const pem = `-----BEGIN CERTIFICATE-----\n${Buffer.from('der').toString('base64')}\n-----END CERTIFICATE-----\n`;
    await account.revokeCertificateWithKey(pem, certKeys, 1);
    const { url, jws } = posts[0]!;
    expect(url).toBe(DIR.revokeCert);
    await jose.flattenedVerify(jws, certKeys.publicKey);
    expect(header(jws)).toMatchObject({
      alg: 'ES384',
      jwk: await jose.exportJWK(certKeys.publicKey),
    });
    expect(header(jws)).not.toHaveProperty('kid');
    expect(payload(jws)).toEqual({
      certificate: Buffer.from('der').toString('base64url'),
      reason: 1,
    });
  });
});

it('revokeCertificateWithKey needs a private key', async () => {
  const { client } = fakeCa();
  const { publicKey } = await keyPair('ES256');
  await expect(
    new AcmeAccount(client, await keyPair('ES256')).revokeCertificateWithKey('pem', { publicKey }),
  ).rejects.toThrow(/no private key/);
});
