/**
 * Integration tests against Pebble (https://github.com/letsencrypt/pebble).
 *
 * Start the servers with `scripts/pebble.sh up`, then run `npm run test:pebble`.
 * Skipped unless PEBBLE_DIRECTORY is set.
 */
import { describe, it, expect, beforeAll } from '@jest/globals';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:tls';
import { Agent } from 'undici';
import {
  AcmeClient,
  AcmeAccount,
  AcmeError,
  AccountDoesNotExistError,
  AlreadyRevokedError,
  RejectedIdentifierError,
  UnauthorizedError,
  AlreadyReplacedError,
  certificateId,
  createAcmeCsr,
  generateKeyPair,
  inspectCertificate,
  splitPemChain,
  type AcmeOrder,
} from '../../src/index.js';

const DIRECTORY = process.env.PEBBLE_DIRECTORY;
const EAB_DIRECTORY = process.env.PEBBLE_EAB_DIRECTORY ?? 'https://localhost:14001/dir';
const CHALLTESTSRV = process.env.CHALLTESTSRV_URL ?? 'http://localhost:8055';
const CA_FILE = process.env.PEBBLE_CA ?? '.pebble/pebble.minica.pem';
const EC = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;

const suite = DIRECTORY ? describe : describe.skip;

let dispatcher: Agent;
const newClient = (url = DIRECTORY as string): AcmeClient =>
  new AcmeClient(url, { http: { dispatcher, timeoutMs: 30_000 } });

let seq = 0;
const name = (label: string): string => `${label}-${process.pid}-${++seq}.example.com`;

async function cts(path: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${CHALLTESTSRV}${path}`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`challtestsrv ${path}: HTTP ${res.status}`);
}

async function newAccount(): Promise<AcmeAccount> {
  const account = new AcmeAccount(newClient(), await generateKeyPair(EC));
  await account.register({ contact: 'admin@example.com', termsOfServiceAgreed: true });
  return account;
}

const http01 = {
  setHttp: async (p: { value: string; additional?: Record<string, unknown> }): Promise<void> =>
    cts('/add-http01', { token: p.additional?.token, content: p.value }),
  waitFor: async (): Promise<void> => {},
};

const dns01 = {
  setDns: async (p: { target: string; value: string }): Promise<void> =>
    cts('/set-txt', { host: `${p.target}.`, value: p.value }),
  waitFor: async (): Promise<void> => {},
};

async function issue(account: AcmeAccount, ready: AcmeOrder, names: string[]): Promise<string> {
  const { derBase64Url } = await createAcmeCsr(names, EC);
  const finalized = await account.finalize(ready, derBase64Url);
  const valid = await account.waitOrder(finalized, ['valid']);
  return account.downloadCertificate(valid);
}

function sans(pem: string): string[] {
  return (new X509Certificate(pem).subjectAltName ?? '')
    .split(', ')
    .map((s) => s.replace(/^DNS:/, ''))
    .sort();
}

suite('Pebble integration', () => {
  beforeAll(() => {
    dispatcher = new Agent({ connect: { ca: readFileSync(CA_FILE, 'utf8') } });
  });

  it('registers an account and finds it again with the same key', async () => {
    const keys = await generateKeyPair(EC);
    const first = new AcmeAccount(newClient(), keys);
    const { accountUrl } = await first.register({
      contact: 'admin@example.com',
      termsOfServiceAgreed: true,
    });
    const again = new AcmeAccount(newClient(), keys);
    const second = await again.register({
      contact: 'admin@example.com',
      termsOfServiceAgreed: true,
    });
    expect(second.accountUrl).toBe(accountUrl);
    expect((await again.getAccount()).status).toBe('valid');
  });

  it('ARI: fetches renewal info, renews with replaces, rejects a second replaces (RFC 9773)', async () => {
    const account = await newAccount();
    const client = newClient();
    const names = [name('ari')];
    const pem = await issue(
      account,
      await account.solveHttp01(await account.createOrder(names), http01),
      names,
    );

    const info = await client.getRenewalInfo(pem);
    expect(info.suggestedWindow.end.getTime()).toBeGreaterThan(
      info.suggestedWindow.start.getTime(),
    );
    expect(info.retryAfter.getTime()).toBeGreaterThan(Date.now());

    const replaces = certificateId(pem);
    const renewal = await account.createOrder(names, { replaces });
    expect(renewal.replaces).toBe(replaces);
    const renewed = await issue(account, await account.solveHttp01(renewal, http01), names);
    expect(sans(renewed)).toEqual(names);

    await expect(account.createOrder(names, { replaces })).rejects.toBeInstanceOf(
      AlreadyReplacedError,
    );
  });

  it('orders with a profile from meta.profiles (draft-ietf-acme-profiles)', async () => {
    const account = await newAccount();
    const profiles = Object.keys((await newClient().getDirectory()).meta?.profiles ?? {});
    expect(profiles.length).toBeGreaterThan(0);
    const profile = profiles[profiles.length - 1] as string;
    const names = [name('profile')];
    const order = await account.createOrder(names, { profile });
    expect(order.profile).toBe(profile);
    const ready = await account.solveHttp01(order, http01);
    expect(sans(await issue(account, ready, names))).toEqual(names);
  });

  it('obtainCertificate registers and issues in one call; the key matches the certificate', async () => {
    const account = new AcmeAccount(newClient(), await generateKeyPair(EC));
    const names = [name('obtain-a'), name('obtain-b')];
    const { certificate, privateKey, order } = await account.obtainCertificate({
      identifiers: names,
      challenge: { type: 'http-01', ...http01 },
      register: { contact: 'admin@example.com', termsOfServiceAgreed: true },
      poll: { intervalMs: 500 },
    });
    expect(order.status).toBe('valid');
    expect(sans(certificate)).toEqual([...names].sort());
    expect(new X509Certificate(certificate).checkPrivateKey(createPrivateKey(privateKey))).toBe(
      true,
    );
  });

  it('issues for an IP address and a DNS name together (RFC 8738)', async () => {
    const account = await newAccount();
    // challtestsrv's address in the scripts/pebble.sh network; Pebble connects to it for HTTP-01
    const ip = process.env.CHALLTESTSRV_IP ?? '10.30.50.3';
    const dnsName = name('ip-mix');
    const { certificate, order } = await account.obtainCertificate({
      identifiers: [ip, dnsName],
      challenge: { type: 'http-01', ...http01 },
      poll: { intervalMs: 500 },
    });
    expect(order.identifiers).toEqual(
      expect.arrayContaining([
        { type: 'ip', value: ip },
        { type: 'dns', value: dnsName },
      ]),
    );
    const altNames = new X509Certificate(certificate).subjectAltName ?? '';
    expect(altNames).toContain(`IP Address:${ip}`);
    expect(altNames).toContain(`DNS:${dnsName}`);
  });

  it('issues a certificate for several names over HTTP-01 (validation spans several polls)', async () => {
    const account = await newAccount();
    const names = [name('http-a'), name('http-b')];
    const order = await account.createOrder(names);
    const ready = await account.solveHttp01(order, http01);
    expect(ready.status).toBe('ready');
    const pem = await issue(account, ready, names);
    expect(sans(pem)).toEqual([...names].sort());
  });

  it('setAllFirst publishes every HTTP-01 response first; cleanup removes them afterwards', async () => {
    const account = await newAccount();
    const names = [name('all-a'), name('all-b'), name('all-c')];
    const events: string[] = [];
    const ready = await account.solveHttp01(await account.createOrder(names), {
      ...http01,
      setHttp: async (p) => {
        events.push('set');
        await http01.setHttp(p);
      },
      waitFor: async () => void events.push('wait'),
      cleanup: async (p) => {
        events.push('cleanup');
        await cts('/del-http01', { token: p.additional?.token });
      },
      setAllFirst: true,
      poll: { intervalMs: 500 },
    });
    expect(events).toEqual([
      'set',
      'set',
      'set',
      'wait',
      'wait',
      'wait',
      'cleanup',
      'cleanup',
      'cleanup',
    ]);
    expect(sans(await issue(account, ready, names))).toEqual([...names].sort());
  });

  it('issues a wildcard certificate over DNS-01', async () => {
    const account = await newAccount();
    const base = name('wild');
    const names = [`*.${base}`, base];
    const order = await account.createOrder(names);
    const ready = await account.solveDns01(order, dns01);
    const pem = await issue(account, ready, names);
    expect(sans(pem)).toEqual([...names].sort());
  });

  it('issues a wildcard certificate over dns-persist-01 (draft-01 record format)', async () => {
    const account = await newAccount();
    const base = name('persist');
    const names = [base, `*.${base}`];
    const records: string[] = [];
    const persist = {
      setDns: async (p: { target: string; value: string }): Promise<void> => {
        records.push(p.value);
        await cts('/set-txt', { host: `${p.target}.`, value: p.value });
      },
      waitFor: async (): Promise<void> => {},
      policy: 'wildcard' as const,
    };
    const ready = await account.solveDnsPersist01(await account.createOrder(names), persist);
    expect(sans(await issue(account, ready, names))).toEqual(names.sort());
    expect(new Set(records)).toEqual(
      new Set([`pebble.letsencrypt.org; accounturi=${account.kid}; policy=wildcard`]),
    );
  });

  it('turns a failed validation into a typed ACME error', async () => {
    const account = await newAccount();
    const order = await account.createOrder([name('fail')]);
    // No HTTP-01 response is published, so Pebble's validation fails
    const error = await account
      .solveHttp01(order, { setHttp: async () => {}, waitFor: async () => {} })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AcmeError);
    expect((error as AcmeError).constructor).not.toBe(AcmeError);
  });

  it('rejects a blocked identifier with RejectedIdentifierError', async () => {
    const account = await newAccount();
    await expect(account.createOrder(['blocked-domain.example'])).rejects.toBeInstanceOf(
      RejectedIdentifierError,
    );
  });

  it('retries badNonce rejections transparently (Pebble rejects 1% of nonces)', async () => {
    const account = await newAccount();
    let badNonce = 0;
    const http = (account as unknown as { signer: { client: AcmeClient } }).signer.client.getHttp();
    const post = http.post.bind(http);
    http.post = (async (...args: Parameters<typeof post>) => {
      const res = await post(...args);
      if ((res.body as { type?: string } | undefined)?.type?.endsWith(':badNonce')) badNonce++;
      return res;
    }) as typeof http.post;
    // Until three rejections were seen and retried; ~300 requests on average
    for (let i = 0; i < 3000 && badNonce < 3; i++) {
      expect((await account.getAccount()).status).toBe('valid');
    }
    expect(badNonce).toBeGreaterThanOrEqual(3);
  });

  it('registers with External Account Binding when the CA requires it', async () => {
    const keys = await generateKeyPair(EC);
    const without = new AcmeAccount(newClient(EAB_DIRECTORY), keys);
    await expect(
      without.register({ contact: 'admin@example.com', termsOfServiceAgreed: true }),
    ).rejects.toBeInstanceOf(AcmeError);
    const account = new AcmeAccount(newClient(EAB_DIRECTORY), keys, {
      externalAccountBinding: {
        kid: 'kid-1',
        hmacKey: 'zWNDZM6eQGHWpSRTPal5eIUYFTu7EajVIoguysqZ9wG44nMEtx3MUAsUDkMTQ12W',
      },
    });
    const { accountUrl } = await account.register({
      contact: 'admin@example.com',
      termsOfServiceAgreed: true,
    });
    expect(accountUrl).toMatch(/^https:\/\//);
  });

  it('revokes a certificate, and a second revocation reports alreadyRevoked', async () => {
    const account = await newAccount();
    const names = [name('revoke')];
    const ready = await account.solveHttp01(await account.createOrder(names), http01);
    const pem = await issue(account, ready, names);
    await account.revokeCertificate(pem, 4);
    await expect(account.revokeCertificate(pem)).rejects.toBeInstanceOf(AlreadyRevokedError);
  });

  // Pebble connects to <identifier>:5001; the host is the Docker network's gateway.
  // Opt-in (PEBBLE_TLS_ALPN=1): a firewall between containers and the host blocks it.
  (process.env.PEBBLE_TLS_ALPN ? it : it.skip)(
    'issues for an IP address over TLS-ALPN-01 with our validation certificate',
    async () => {
      const ip = process.env.PEBBLE_HOST_IP ?? '10.30.50.1';
      let server: Server | undefined;
      try {
        const account = await newAccount();
        const { certificate } = await account.obtainCertificate({
          identifiers: [ip],
          challenge: {
            type: 'tls-alpn-01',
            setTls: async (p) => {
              const { certificate: cert, privateKey: key } = p.additional as Record<string, string>;
              server = createServer({ cert, key, ALPNProtocols: ['acme-tls/1'] });
              await new Promise<void>((resolve) => server?.listen(5001, '0.0.0.0', resolve));
            },
            waitFor: async () => {},
            cleanup: async () => {
              await new Promise((resolve) => server?.close(resolve));
              server = undefined;
            },
          },
          poll: { intervalMs: 500 },
        });
        expect(new X509Certificate(certificate).subjectAltName).toBe(`IP Address:${ip}`);
      } finally {
        server?.close();
      }
    },
  );

  it('lists the alternate chain and picks it by its root issuer name', async () => {
    const account = await newAccount();
    const names = [name('chains')];
    const ready = await account.solveHttp01(await account.createOrder(names), http01);
    const { derBase64Url } = await createAcmeCsr(names, EC);
    const valid = await account.waitOrder(await account.finalize(ready, derBase64Url), ['valid']);

    const chains = await account.listChains(valid); // scripts/pebble.sh: PEBBLE_ALTERNATE_ROOTS=1
    expect(chains).toHaveLength(2);
    const roots = chains.map(
      (c) => inspectCertificate(splitPemChain(c).at(-1) as string).issuerCommonName,
    );
    expect(roots[0]).not.toBe(roots[1]);
    expect(await account.downloadCertificate(valid, { preferredChain: roots[1] as string })).toBe(
      chains[1],
    );
    expect(inspectCertificate(chains[1] as string).dnsNames).toEqual(names);
  });

  it('rolls the account key over: the new key works, the old one finds no account', async () => {
    const account = await newAccount();
    const oldKeys = account.keys;
    const kid = account.kid;
    const newKeys = await generateKeyPair({ kind: 'ec', namedCurve: 'P-384', hash: 'SHA-384' });
    await account.rolloverKey(newKeys);

    // the account works with the new key, through a full order
    const names = [name('rollover')];
    const ready = await account.solveHttp01(await account.createOrder(names), http01);
    expect(sans(await issue(account, ready, names))).toEqual(names);

    // the new key finds the same account; the old key finds none
    expect((await new AcmeAccount(newClient(), newKeys).findAccount()).accountUrl).toBe(kid);
    await expect(new AcmeAccount(newClient(), oldKeys).findAccount()).rejects.toBeInstanceOf(
      AccountDoesNotExistError,
    );
  });

  it('updates the contact list, deactivates an authorization, then the account', async () => {
    const account = await newAccount();
    expect((await account.updateAccount({ contact: ['ops@example.com'] })).contact).toEqual([
      'mailto:ops@example.com',
    ]);

    const order = await account.createOrder([name('deact')]);
    const authz = await account.deactivateAuthorization(order.authorizations[0] as string);
    expect(authz.status).toBe('deactivated');

    expect((await account.deactivate()).status).toBe('deactivated');
    await expect(account.createOrder([name('after-deact')])).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('revokes with the certificate key when the account key is not used', async () => {
    const account = await newAccount();
    const names = [name('revoke-key')];
    const ready = await account.solveHttp01(await account.createOrder(names), http01);
    const { derBase64Url, keys } = await createAcmeCsr(names, EC);
    const valid = await account.waitOrder(await account.finalize(ready, derBase64Url), ['valid']);
    const pem = await account.downloadCertificate(valid);

    // a fresh object that never registered: only the certificate key signs
    const stranger = new AcmeAccount(newClient(), await generateKeyPair(EC));
    await stranger.revokeCertificateWithKey(pem, keys, 1);
    await expect(account.revokeCertificate(pem)).rejects.toBeInstanceOf(AlreadyRevokedError);
  });
});
