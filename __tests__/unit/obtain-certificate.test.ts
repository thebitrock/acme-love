import { asAccountUrl } from '../../src/lib/types/branded.js';
import { describe, it, expect, jest } from '@jest/globals';
import { createPrivateKey, webcrypto } from 'node:crypto';
import {
  AcmeAccount,
  AcmeClient,
  AccountError,
  exportPrivateKeyPem,
  generateKeyPair,
  type AcmeOrder,
} from '../../src/index.js';

type AnyFn = (...args: any[]) => any;
const EC = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';

const order = (status: AcmeOrder['status']): AcmeOrder =>
  ({
    status,
    url: 'https://ca.test/order/1',
    identifiers: [],
    authorizations: [],
    finalize: 'https://ca.test/f',
  }) as AcmeOrder;

async function accountWithSpies(kid?: string) {
  const account = new AcmeAccount(
    new AcmeClient('https://ca.test/dir'),
    await generateKeyPair(EC),
    kid ? { kid: asAccountUrl(kid) } : {},
  );
  const calls: string[] = [];
  const spy = <K extends keyof AcmeAccount>(name: K, value: unknown) =>
    jest.spyOn(account, name as any).mockImplementation((async (...args: unknown[]) => {
      calls.push(name);
      return typeof value === 'function' ? (value as AnyFn)(...args) : value;
    }) as any);
  const s = {
    register: spy('register', {
      accountUrl: 'https://ca.test/acct/1',
      account: { status: 'valid' },
    }),
    createOrder: spy('createOrder', order('pending')),
    solveDns01: spy('solveDns01', order('ready')),
    solveHttp01: spy('solveHttp01', order('ready')),
    finalize: spy('finalize', order('processing')),
    waitOrder: spy('waitOrder', order('valid')),
    downloadCertificate: spy('downloadCertificate', PEM),
  };
  return { account, calls, s };
}

describe('AcmeAccount.obtainCertificate (#40)', () => {
  it('runs register → order → solve → finalize → wait → download and returns PEMs', async () => {
    const { account, calls, s } = await accountWithSpies();
    const controller = new AbortController();
    const setDns = async (): Promise<void> => {};
    const waitFor = async (): Promise<void> => {};

    const result = await account.obtainCertificate({
      identifiers: ['a.test', '*.a.test'],
      challenge: { type: 'dns-01', setDns, waitFor },
      register: { contact: 'admin@a.test', termsOfServiceAgreed: true },
      profile: 'shortlived',
      replaces: 'aki.serial',
      poll: { intervalMs: 10 },
      signal: controller.signal,
    });

    expect(calls).toEqual([
      'register',
      'createOrder',
      'solveDns01',
      'finalize',
      'waitOrder',
      'downloadCertificate',
    ]);
    expect(s.createOrder).toHaveBeenCalledWith(['a.test', '*.a.test'], {
      profile: 'shortlived',
      replaces: 'aki.serial',
    });
    expect(s.solveDns01.mock.calls[0]?.[1]).toMatchObject({
      type: 'dns-01',
      setDns,
      waitFor,
      poll: { intervalMs: 10 },
      signal: controller.signal,
    });
    expect(s.waitOrder.mock.calls[0]?.slice(1)).toEqual([
      ['valid'],
      { intervalMs: 10, signal: controller.signal },
    ]);
    // finalize gets a CSR for the requested names
    expect(typeof s.finalize.mock.calls[0]?.[1]).toBe('string');
    expect(result.certificate).toBe(PEM);
    expect(result.order.status).toBe('valid');
    expect(createPrivateKey(result.privateKey).asymmetricKeyType).toBe('ec');
  });

  it('skips registration when the account has a kid and uses solveHttp01 for http-01', async () => {
    const { account, calls } = await accountWithSpies('https://ca.test/acct/9');
    await account.obtainCertificate({
      identifiers: ['b.test'],
      challenge: { type: 'http-01', setHttp: async () => {}, waitFor: async () => {} },
      key: { kind: 'rsa', modulusLength: 2048, hash: 'SHA-256' },
    });
    expect(calls).toEqual([
      'createOrder',
      'solveHttp01',
      'finalize',
      'waitOrder',
      'downloadCertificate',
    ]);
  });

  it('throws AccountError without a kid and without register, before any request', async () => {
    const { account, calls } = await accountWithSpies();
    await expect(
      account.obtainCertificate({
        identifiers: ['c.test'],
        challenge: { type: 'http-01', setHttp: async () => {}, waitFor: async () => {} },
      }),
    ).rejects.toBeInstanceOf(AccountError);
    expect(calls).toEqual([]);
  });

  it('stops before finalize when the signal aborts during the solve', async () => {
    const { account, calls, s } = await accountWithSpies('https://ca.test/acct/9');
    const controller = new AbortController();
    s.solveDns01.mockImplementation((async () => {
      controller.abort(new Error('stop'));
      return order('ready');
    }) as any);
    await expect(
      account.obtainCertificate({
        identifiers: ['d.test'],
        challenge: { type: 'dns-01', setDns: async () => {}, waitFor: async () => {} },
        signal: controller.signal,
      }),
    ).rejects.toThrow('stop');
    expect(calls).toEqual(['createOrder']);
  });
});

describe('exportPrivateKeyPem', () => {
  it('exports a PKCS#8 PEM that Node can load', async () => {
    const { privateKey } = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-384' },
      true,
      ['sign', 'verify'],
    );
    const pem = await exportPrivateKeyPem(privateKey);
    expect(pem).toMatch(
      /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----\n$/,
    );
    expect(pem.split('\n').every((line) => line.length <= 64)).toBe(true);
    expect(createPrivateKey(pem).asymmetricKeyDetails?.namedCurve).toBe('secp384r1');
  });
});

describe('operation error guards', () => {
  it('recognise their own error class only', async () => {
    const {
      isDirectoryError,
      isNonceError,
      isRenewalInfoError,
      DirectoryError,
      NonceError,
      RenewalInfoError,
    } = await import('../../src/index.js');
    const dir = DirectoryError.invalid('https://ca.test/dir', ['newOrder']);
    const nonce = NonceError.cleared('default');
    const ari = RenewalInfoError.invalid('https://ca.test/ri/x');
    expect([isDirectoryError(dir), isNonceError(nonce), isRenewalInfoError(ari)]).toEqual([
      true,
      true,
      true,
    ]);
    expect([isDirectoryError(ari), isNonceError(dir), isRenewalInfoError(nonce)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(AccountError.missingPrivateKey()).toBeInstanceOf(AccountError);
  });
});
