import { describe, it, expect } from '@jest/globals';
import { createErrorFromProblem } from '../../src/lib/errors/factory.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import type { AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import {
  AcmeError,
  MalformedError,
  RateLimitedError,
} from '../../src/lib/errors/acme-server-errors.js';

const HTML = '<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>';

describe('errors for non-problem response bodies (#72)', () => {
  it('keeps the HTTP status and an excerpt of an HTML body', () => {
    const error = createErrorFromProblem(HTML, { 'content-type': 'text/html' }, 502);
    expect(error.status).toBe(502);
    expect(error.message).toContain('HTTP 502');
    expect(error.message).toContain('502 Bad Gateway');
  });

  it('treats a binary body as non-problem too', () => {
    const error = createErrorFromProblem(Buffer.from('upstream reset'), {}, 503);
    expect(error.status).toBe(503);
    expect(error.message).toContain('upstream reset');
  });

  it('limits the excerpt to 200 characters', () => {
    const error = createErrorFromProblem('x'.repeat(10_000), {}, 500);
    expect(error.message.length).toBeLessThan(260);
  });

  it('uses the HTTP status for a problem document without a status field', () => {
    const error = createErrorFromProblem(
      { type: 'urn:ietf:params:acme:error:malformed', detail: 'bad' },
      {},
      400,
    );
    expect(error).toBeInstanceOf(MalformedError);
    expect(error.status).toBe(400);
  });

  it('a proxy 502 on newOrder surfaces with status 502', async () => {
    const signer = {
      getDirectory: async () => ({ newOrder: 'https://acme.test/new-order' }),
      signedPost: async () => ({
        statusCode: 502,
        headers: { 'content-type': 'text/html' },
        body: HTML,
      }),
    } as unknown as AcmeRequestSigner;
    const error = (await new AcmeOrderManager(signer)
      .createOrder(['example.com'])
      .catch((e: unknown) => e)) as { status?: number; message: string };
    expect(error.status).toBe(502);
    expect(error.message).toContain('Bad Gateway');
  });
});

describe('malformed problem fields (#135)', () => {
  it('a non-string detail does not crash the factory', () => {
    const err = createErrorFromProblem({ detail: 123, title: ['x'] }, {}, 500);
    expect(err).toBeInstanceOf(AcmeError);
    expect(err.detail).toBe('Unknown error');
    expect(err.status).toBe(500);
  });

  it('an unparseable retryAfter is dropped', () => {
    const err = createErrorFromProblem(
      {
        type: 'urn:ietf:params:acme:error:rateLimited',
        detail: 'slow down',
        retryAfter: 'garbage',
      },
      {},
      429,
    );
    expect(err).toBeInstanceOf(RateLimitedError);
    expect((err as InstanceType<typeof RateLimitedError>).retryAfter).toBeUndefined();
  });
});
