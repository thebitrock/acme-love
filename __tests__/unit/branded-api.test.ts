import { describe, it, expect } from '@jest/globals';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import { createAcmeCsr } from '../../src/lib/crypto/csr.js';
import { OrderError } from '../../src/lib/errors/acme-operation-errors.js';
import type { AcmeOrder } from '../../src/lib/types/order.js';
import type { PemString } from '../../src/lib/types/branded.js';

const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';
const order = { status: 'valid', certificate: 'https://acme.test/cert/1' } as AcmeOrder;

function managerReturning(body: unknown): AcmeOrderManager {
  const signer = {
    signedPost: async () => ({ statusCode: 200, headers: {}, body }),
  } as unknown as AcmeRequestSigner;
  return new AcmeOrderManager(signer);
}

describe('branded types in the core API (#82)', () => {
  it('downloadCertificate returns a PemString for a string or Buffer PEM body', async () => {
    const fromString: PemString = await managerReturning(PEM).downloadCertificate(order);
    const fromBuffer = await managerReturning(Buffer.from(PEM)).downloadCertificate(order);
    expect(fromString).toBe(PEM);
    expect(fromBuffer).toBe(PEM);
  });

  it.each([{ detail: 'json' }, '<html>502</html>', null])(
    'downloadCertificate rejects a non-PEM body %#',
    async (body) => {
      await expect(managerReturning(body).downloadCertificate(order)).rejects.toBeInstanceOf(
        OrderError,
      );
    },
  );

  it('createAcmeCsr output is accepted by finalize without a cast', async () => {
    const { derBase64Url } = await createAcmeCsr(['example.com'], {
      kind: 'ec',
      namedCurve: 'P-256',
      hash: 'SHA-256',
    });
    let sent: unknown;
    const signer = {
      signedPost: async (_url: string, payload: unknown) => {
        sent = payload;
        return { statusCode: 200, headers: {}, body: { status: 'processing' } };
      },
    } as unknown as AcmeRequestSigner;
    await new AcmeOrderManager(signer).finalize(
      { status: 'ready', finalize: 'https://acme.test/f' } as AcmeOrder,
      derBase64Url,
    );
    expect(sent).toEqual({ csr: derBase64Url });
  });
});
