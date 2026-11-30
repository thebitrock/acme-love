import { describe, it, expect } from '@jest/globals';
import { AcmeHttpClient } from '../../src/lib/transport/http-client.js';
import { createAcmeCsr } from '../../src/lib/crypto/csr.js';
import {
  AccountError,
  AcmeOperationError,
  OrderError,
  TransportError,
  isTransportError,
} from '../../src/index.js';

describe('typed errors instead of bare Error (#146)', () => {
  it('transport: non-HTTPS and invalid URLs', async () => {
    const http = new AcmeHttpClient();
    const insecure = await http.get('http://acme.test/dir').catch((e: unknown) => e);
    expect(insecure).toBeInstanceOf(TransportError);
    expect(insecure).toBeInstanceOf(AcmeOperationError);
    expect((insecure as Error).message).toBe(
      'ACME protocol requires HTTPS, got "http:" for http://acme.test/dir',
    );
    const invalid = await http.get('not a url').catch((e: unknown) => e);
    expect(isTransportError(invalid)).toBe(true);
    expect((invalid as Error).cause).toBeDefined();
  });

  it('csr: no identifiers', async () => {
    await expect(
      createAcmeCsr([], { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' }),
    ).rejects.toBeInstanceOf(OrderError);
  });

  it('factories keep the old messages', () => {
    expect(AccountError.invalidEabKey().message).toBe(
      'EAB HMAC key must be a valid base64url-encoded string',
    );
    expect(AccountError.unsupportedKey('EC curve: P-192').message).toBe(
      'Unsupported EC curve: P-192',
    );
    expect(TransportError.bodyTooLarge(10).message).toBe(
      'Response body exceeds maximum allowed size of 10 bytes',
    );
  });
});
