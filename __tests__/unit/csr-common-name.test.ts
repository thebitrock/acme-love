import { describe, it, expect } from '@jest/globals';
import { Pkcs10CertificateRequest } from '@peculiar/x509';
import { createAcmeCsr } from '../../src/lib/crypto/csr.js';

const EC = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;

describe('createAcmeCsr common name (#81)', () => {
  it('sets CN to the first name when it fits in 64 characters', async () => {
    const { pem } = await createAcmeCsr(['short.example.com', 'www.example.com'], EC);
    expect(new Pkcs10CertificateRequest(pem).subject).toBe('CN=short.example.com');
  });

  it('leaves CN out (SAN only) when the first name is longer than 64 characters', async () => {
    const long = `${'a'.repeat(60)}.example.com`;
    const { pem } = await createAcmeCsr([long, 'www.example.com'], EC);
    const csr = new Pkcs10CertificateRequest(pem);
    expect(csr.subject).toBe('');
    expect(await csr.verify()).toBe(true);
    const san = csr.extensions.find((e) => e.type === '2.5.29.17');
    expect(san?.toString()).toContain(long);
  });
});
