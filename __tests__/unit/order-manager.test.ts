import { describe, it, expect, jest } from '@jest/globals';
import { asBase64Url } from '../../src/lib/types/branded.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import { OrderError } from '../../src/lib/errors/acme-operation-errors.js';
import type { AcmeOrder } from '../../src/lib/types/order.js';

function makeOrder(overrides: Partial<AcmeOrder> = {}): AcmeOrder {
  return {
    status: 'pending',
    identifiers: [],
    authorizations: [],
    expires: '',
    finalize: 'https://acme.test/order/1/finalize',
    ...overrides,
  } as AcmeOrder;
}

function makeMockSigner(responses: any[] = []) {
  let callIndex = 0;
  return {
    signedPost: jest.fn(async () => {
      if (callIndex < responses.length) {
        return responses[callIndex++];
      }
      return { statusCode: 200, headers: {}, body: {} };
    }),
    getDirectory: jest.fn(async () => ({
      newNonce: 'https://acme.test/acme/new-nonce',
      newAccount: 'https://acme.test/acme/new-acct',
      newOrder: 'https://acme.test/acme/new-order',
      revokeCert: 'https://acme.test/acme/revoke-cert',
      keyChange: 'https://acme.test/acme/key-change',
    })),
  } as any;
}

describe('AcmeOrderManager', () => {
  describe('createOrder', () => {
    it('creates order and sets url from location header', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 201,
          headers: { location: 'https://acme.test/order/1' },
          body: {
            status: 'pending',
            identifiers: [{ type: 'dns', value: 'example.com' }],
            authorizations: ['https://acme.test/authz/1'],
            finalize: 'https://acme.test/order/1/finalize',
          },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = await manager.createOrder(['example.com']);
      expect(order.status).toBe('pending');
      expect(order.url).toBe('https://acme.test/order/1');
      expect(signer.getDirectory).toHaveBeenCalled();
      expect(signer.signedPost).toHaveBeenCalledWith('https://acme.test/acme/new-order', {
        identifiers: [{ type: 'dns', value: 'example.com' }],
      });
    });

    it('throws on non-HTTPS Location header', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 201,
          headers: { location: 'http://insecure.test/order/1' },
          body: { status: 'pending', identifiers: [], authorizations: [], finalize: '' },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const error = await manager.createOrder(['example.com']).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(OrderError);
      expect((error as Error).message).toContain('Invalid order URL');
    });

    it('throws on invalid Location URL', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 201,
          headers: { location: 'not-a-url' },
          body: { status: 'pending', identifiers: [], authorizations: [], finalize: '' },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      await expect(manager.createOrder(['example.com'])).rejects.toThrow('Invalid order URL');
    });

    it('throws on non-201 response', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 400,
          headers: {},
          body: {
            type: 'urn:ietf:params:acme:error:malformed',
            detail: 'bad request',
          },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      await expect(manager.createOrder(['bad.com'])).rejects.toThrow();
    });
  });

  describe('finalize', () => {
    it('finalizes order with CSR', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 200,
          headers: {},
          body: { status: 'processing', url: 'https://acme.test/order/1' },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'ready', url: 'https://acme.test/order/1' });
      const result = await manager.finalize(order, asBase64Url('base64url-csr'));
      expect(result.status).toBe('processing');
      expect(result.url).toBe('https://acme.test/order/1');
      expect(signer.signedPost).toHaveBeenCalledWith('https://acme.test/order/1/finalize', {
        csr: 'base64url-csr',
      });
    });

    it('throws when no finalize URL', async () => {
      const signer = makeMockSigner();
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'ready', finalize: undefined as any });
      await expect(manager.finalize(order, asBase64Url('csr'))).rejects.toThrow('finalize');
    });

    it('throws on non-200 response', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 403,
          headers: {},
          body: {
            type: 'urn:ietf:params:acme:error:orderNotReady',
            detail: 'not ready',
          },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'ready' });
      await expect(manager.finalize(order, asBase64Url('csr'))).rejects.toThrow();
    });
  });

  describe('waitOrder on invalid orders', () => {
    const processing = { statusCode: 200, headers: {}, body: { status: 'processing' } };
    const unauthorized = {
      type: 'urn:ietf:params:acme:error:unauthorized',
      detail: 'Incorrect TXT record found at _acme-challenge.example.com',
      status: 403,
    };

    async function runWithFakeTimers(manager: AcmeOrderManager, order: AcmeOrder) {
      jest.useFakeTimers();
      try {
        const settled = manager.waitOrder(order, ['ready', 'valid']).then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
        for (let i = 0; i < 5; i++) {
          await jest.advanceTimersByTimeAsync(5_000);
        }
        return await settled;
      } finally {
        jest.useRealTimers();
      }
    }

    it('stops polling and throws the order error once the order becomes invalid', async () => {
      const signer = makeMockSigner([
        processing,
        processing,
        { statusCode: 200, headers: {}, body: { status: 'invalid', error: unauthorized } },
        processing,
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'pending', url: 'https://acme.test/order/1' });

      const result = (await runWithFakeTimers(manager, order)) as { error?: any };

      expect(signer.signedPost).toHaveBeenCalledTimes(3);
      expect(result.error).toBeDefined();
      expect(result.error.name).toBe('UnauthorizedError');
      expect(result.error.detail).toBe(unauthorized.detail);
    });

    it('fails immediately when the order passed in is already invalid', async () => {
      const signer = makeMockSigner();
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({
        status: 'invalid',
        url: 'https://acme.test/order/1',
        error: unauthorized,
      } as Partial<AcmeOrder>);

      await expect(manager.waitOrder(order, ['ready'])).rejects.toMatchObject({
        detail: unauthorized.detail,
      });
      expect(signer.signedPost).not.toHaveBeenCalled();
    });

    it('without order.error, fetches the authorizations and throws the challenge error', async () => {
      const signer = makeMockSigner([
        processing,
        {
          statusCode: 200,
          headers: {},
          body: {
            status: 'invalid',
            authorizations: ['https://acme.test/authz/1', 'https://acme.test/authz/2'],
          },
        },
        {
          statusCode: 200,
          headers: {},
          body: {
            status: 'valid',
            identifier: { type: 'dns', value: 'a.example.com' },
            challenges: [{ type: 'dns-01', status: 'valid', url: 'https://acme.test/chall/1' }],
          },
        },
        {
          statusCode: 200,
          headers: {},
          body: {
            status: 'invalid',
            identifier: { type: 'dns', value: 'example.com' },
            challenges: [
              {
                type: 'dns-01',
                status: 'invalid',
                url: 'https://acme.test/chall/2',
                error: unauthorized,
              },
            ],
          },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'pending', url: 'https://acme.test/order/1' });

      const result = (await runWithFakeTimers(manager, order)) as { error?: any };

      expect(result.error?.name).toBe('UnauthorizedError');
      expect(result.error?.detail).toBe(unauthorized.detail);
      expect(signer.signedPost.mock.calls.map((c: any[]) => c[0])).toEqual([
        'https://acme.test/order/1',
        'https://acme.test/order/1',
        'https://acme.test/authz/1',
        'https://acme.test/authz/2',
      ]);
      expect(signer.signedPost.mock.calls.every((c: any[]) => c[1] === null)).toBe(true);
    });

    it('without any error detail, throws an invalid-order OrderError', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 200,
          headers: {},
          body: { status: 'invalid', authorizations: ['https://acme.test/authz/1'] },
        },
        {
          statusCode: 200,
          headers: {},
          body: {
            status: 'invalid',
            identifier: { type: 'dns', value: 'example.com' },
            challenges: [],
          },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'pending', url: 'https://acme.test/order/1' });

      const result = (await runWithFakeTimers(manager, order)) as { error?: any };

      expect(result.error?.name).toBe('AuthorizationError');
      expect(result.error?.message).toContain('example.com');
      expect(signer.signedPost).toHaveBeenCalledTimes(2);
    });
  });

  describe('waitOrder', () => {
    it('returns immediately when order already in target status', async () => {
      const signer = makeMockSigner();
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({
        status: 'valid',
        url: 'https://acme.test/order/1',
        certificate: 'https://acme.test/cert/1',
      });
      const result = await manager.waitOrder(order, ['valid']);
      expect(result.status).toBe('valid');
      expect(signer.signedPost).not.toHaveBeenCalled();
    });

    it('polls until target status reached', async () => {
      const signer = makeMockSigner([
        { statusCode: 200, headers: {}, body: { status: 'processing' } },
        {
          statusCode: 200,
          headers: {},
          body: { status: 'valid', certificate: 'https://acme.test/cert/1' },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'processing', url: 'https://acme.test/order/1' });
      const result = await manager.waitOrder(order, ['valid']);
      expect(result.status).toBe('valid');
    });

    it('polls the original order URL on every attempt and keeps url on the result', async () => {
      jest.useFakeTimers();
      try {
        const processing = { statusCode: 200, headers: {}, body: { status: 'processing' } };
        const signer = makeMockSigner([
          processing,
          processing,
          processing,
          {
            statusCode: 200,
            headers: {},
            body: { status: 'valid', certificate: 'https://acme.test/cert/1' },
          },
        ]);
        const manager = new AcmeOrderManager(signer);
        const order = makeOrder({ status: 'processing', url: 'https://acme.test/order/1' });

        const pending = manager.waitOrder(order, ['valid']);
        for (let i = 0; i < 4; i++) {
          await jest.advanceTimersByTimeAsync(5_000);
        }
        const result = await pending;

        expect(signer.signedPost).toHaveBeenCalledTimes(4);
        for (const call of signer.signedPost.mock.calls) {
          expect(call.slice(0, 2)).toEqual(['https://acme.test/order/1', null]);
        }
        expect(result.status).toBe('valid');
        expect(result.url).toBe('https://acme.test/order/1');
      } finally {
        jest.useRealTimers();
      }
    });

    it('waits for the Retry-After of the previous poll, clamped to 1-60 s (RFC 8555 §7.4)', async () => {
      jest.useFakeTimers();
      try {
        const processing = (retryAfter?: string) => ({
          statusCode: 200,
          headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
          body: { status: 'processing' },
        });
        const signer = makeMockSigner([
          processing('20'),
          processing('0'),
          processing('3600'),
          processing(),
          { statusCode: 200, headers: {}, body: { status: 'valid' } },
        ]);
        const manager = new AcmeOrderManager(signer);
        const order = makeOrder({ status: 'processing', url: 'https://acme.test/order/1' });
        const pending = manager.waitOrder(order, ['valid']);
        const polls = (): number => signer.signedPost.mock.calls.length;

        // first poll after the default 5 s
        await jest.advanceTimersByTimeAsync(5_000);
        expect(polls()).toBe(1);
        // Retry-After: 20 → not after 5 s, only after 20 s
        await jest.advanceTimersByTimeAsync(19_999);
        expect(polls()).toBe(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(polls()).toBe(2);
        // Retry-After: 0 → at least 1 s
        await jest.advanceTimersByTimeAsync(999);
        expect(polls()).toBe(2);
        await jest.advanceTimersByTimeAsync(1);
        expect(polls()).toBe(3);
        // Retry-After: 3600 → at most 60 s
        await jest.advanceTimersByTimeAsync(60_000);
        expect(polls()).toBe(4);
        // no Retry-After → default 5 s
        await jest.advanceTimersByTimeAsync(5_000);
        expect(polls()).toBe(5);
        expect((await pending).status).toBe('valid');
      } finally {
        jest.useRealTimers();
      }
    });

    it('throws when the order has no url and polling is needed', async () => {
      jest.useFakeTimers();
      try {
        const signer = makeMockSigner();
        const manager = new AcmeOrderManager(signer);
        const order = makeOrder({ status: 'processing' });
        const assertion = expect(manager.waitOrder(order, ['valid'])).rejects.toThrow('order URL');
        await jest.advanceTimersByTimeAsync(5_000);
        await assertion;
        expect(signer.signedPost).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('downloadCertificate', () => {
    it('downloads certificate PEM', async () => {
      const certPem = '-----BEGIN CERTIFICATE-----\nMIIB...\n-----END CERTIFICATE-----';
      const signer = makeMockSigner([{ statusCode: 200, headers: {}, body: certPem }]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'valid', certificate: 'https://acme.test/cert/1' });
      const cert = await manager.downloadCertificate(order);
      expect(cert).toBe(certPem);
    });

    it('throws when no certificate URL', async () => {
      const signer = makeMockSigner();
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'valid', certificate: undefined as any });
      await expect(manager.downloadCertificate(order)).rejects.toThrow('certificate');
    });

    it('throws on non-200 response', async () => {
      const signer = makeMockSigner([
        {
          statusCode: 404,
          headers: {},
          body: { type: 'urn:ietf:params:acme:error:malformed', detail: 'not found' },
        },
      ]);
      const manager = new AcmeOrderManager(signer);
      const order = makeOrder({ status: 'valid', certificate: 'https://acme.test/cert/1' });
      await expect(manager.downloadCertificate(order)).rejects.toThrow();
    });
  });
});
