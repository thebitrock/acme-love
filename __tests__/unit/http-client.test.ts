import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { MockAgent, type Dispatcher } from 'undici';
import { AcmeHttpClient } from '../../src/lib/transport/http-client.js';
import { AcmeClient } from '../../src/lib/core/acme-client.js';
import { DirectoryError, TransportError } from '../../src/lib/errors/acme-operation-errors.js';
import { isRetryableError } from '../../src/lib/transport/retry.js';

const ORIGIN = 'https://acme.test';
const JSON_CT = { 'content-type': 'application/json' };

let agent: MockAgent;
let pool: ReturnType<MockAgent['get']>;

beforeEach(() => {
  agent = new MockAgent();
  agent.disableNetConnect();
  pool = agent.get(ORIGIN);
});

afterEach(async () => {
  await agent.close();
});

const client = (opts: { timeoutMs?: number } = {}): AcmeHttpClient =>
  new AcmeHttpClient({ dispatcher: agent, ...opts });

describe('AcmeHttpClient (undici MockAgent)', () => {
  it('GET sends a User-Agent and parses JSON', async () => {
    let seen: Record<string, string> = {};
    pool.intercept({ path: '/dir', method: 'GET' }).reply((opts) => {
      seen = opts.headers as Record<string, string>;
      return { statusCode: 200, data: { ok: true }, responseOptions: { headers: JSON_CT } };
    });
    const res = await client().get(`${ORIGIN}/dir`);
    expect(res.body).toEqual({ ok: true });
    expect(Object.keys(seen).some((k) => k.toLowerCase() === 'user-agent')).toBe(true);
  });

  it('keeps a caller-supplied User-Agent', async () => {
    let seen: Record<string, string> = {};
    pool.intercept({ path: '/dir', method: 'GET' }).reply((opts) => {
      seen = opts.headers as Record<string, string>;
      return { statusCode: 200, data: '{}', responseOptions: { headers: JSON_CT } };
    });
    await client().get(`${ORIGIN}/dir`, { 'User-Agent': 'custom/1.0' });
    expect(seen['User-Agent']).toBe('custom/1.0');
  });

  it.each([
    ['object', { a: 1 }, '{"a":1}'],
    ['string', 'raw', 'raw'],
    ['Uint8Array', new TextEncoder().encode('bytes'), 'bytes'],
    ['ArrayBuffer', new TextEncoder().encode('ab').buffer, 'ab'],
  ])('POST serializes a %s body', async (_kind, body, expected) => {
    let sent = '';
    pool.intercept({ path: '/new', method: 'POST' }).reply((opts) => {
      sent =
        typeof opts.body === 'string' ? opts.body : Buffer.from(opts.body as Uint8Array).toString();
      return { statusCode: 201, data: '{}', responseOptions: { headers: JSON_CT } };
    });
    const res = await client().post(`${ORIGIN}/new`, body);
    expect(res.statusCode).toBe(201);
    expect(sent).toBe(expected);
  });

  it('HEAD returns headers and no body', async () => {
    pool
      .intercept({ path: '/nonce', method: 'HEAD' })
      .reply(200, '', { headers: { 'replay-nonce': 'abc123' } });
    const res = await client().head(`${ORIGIN}/nonce`);
    expect(res.body).toBeUndefined();
    expect(res.headers['replay-nonce']).toBe('abc123');
  });

  it.each([
    ['text/plain', 'hello', 'hello'],
    [
      'application/pem-certificate-chain',
      '-----BEGIN CERTIFICATE-----',
      '-----BEGIN CERTIFICATE-----',
    ],
    [
      'application/problem+json',
      '{"type":"urn:x","detail":"bad"}',
      { type: 'urn:x', detail: 'bad' },
    ],
  ])('parses %s', async (ct, data, expected) => {
    pool
      .intercept({ path: '/x', method: 'GET' })
      .reply(200, data, { headers: { 'content-type': ct } });
    expect((await client().get(`${ORIGIN}/x`)).body).toEqual(expected);
  });

  it('returns a Buffer for other or missing content types', async () => {
    pool.intercept({ path: '/bin', method: 'GET' }).reply(200, 'abcd');
    const res = await client().get(`${ORIGIN}/bin`);
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect((res.body as Buffer).toString()).toBe('abcd');
  });

  it('returns 429 and 503 responses to the caller', async () => {
    pool.intercept({ path: '/rl', method: 'GET' }).reply(503, 'Service Unavailable', {
      headers: { 'content-type': 'text/plain', 'retry-after': '5' },
    });
    const res = await client().get(`${ORIGIN}/rl`);
    expect(res.statusCode).toBe(503);
    expect(res.body).toBe('Service Unavailable');
  });

  it('enforces the size limit while reading, without a Content-Length header', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024) });
    pool.intercept({ path: '/big', method: 'GET' }).reply(200, big, { headers: JSON_CT });
    await expect(client().get(`${ORIGIN}/big`)).rejects.toThrow('exceeds maximum allowed size');
  });

  it('passes timeoutMs to undici as headers and body timeouts', async () => {
    const seen: Dispatcher.RequestOptions[] = [];
    const spy = {
      request: (opts: Dispatcher.RequestOptions) => {
        seen.push(opts);
        return agent.request(opts);
      },
    } as unknown as Dispatcher;
    pool.intercept({ path: '/t', method: 'GET' }).reply(200, '{}', { headers: JSON_CT });
    await new AcmeHttpClient({ dispatcher: spy, timeoutMs: 1234 }).get(`${ORIGIN}/t`);
    expect(seen[0]).toMatchObject({ headersTimeout: 1234, bodyTimeout: 1234 });
  });

  it('does not pass a dispatcher key to the dispatcher (undici 8 Agents reject it)', async () => {
    const seen: Dispatcher.DispatchOptions[] = [];
    const strict = {
      dispatch: (opts: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler) => {
        seen.push(opts);
        return agent.dispatch(opts, handler);
      },
      request: (opts: Dispatcher.RequestOptions) => {
        if ('dispatcher' in opts) throw new Error('opts.dispatcher is not supported');
        return agent.request(opts);
      },
    } as unknown as Dispatcher;
    pool.intercept({ path: '/d?x=1', method: 'GET' }).reply(200, '{}', { headers: JSON_CT });
    const res = await new AcmeHttpClient({ dispatcher: strict }).get(`${ORIGIN}/d?x=1`);
    expect(res.statusCode).toBe(200);
    for (const opts of seen) expect(opts).not.toHaveProperty('dispatcher');
  });

  it.each([
    ['GET', (c: AcmeHttpClient) => c.get('http://insecure.test/dir')],
    ['POST', (c: AcmeHttpClient) => c.post('http://insecure.test/new', {})],
    ['HEAD', (c: AcmeHttpClient) => c.head('http://insecure.test/nonce')],
  ])('%s rejects http:// URLs', async (_m, call) => {
    await expect(call(client())).rejects.toThrow('ACME protocol requires HTTPS');
  });

  it('rejects invalid URLs', async () => {
    await expect(client().get('not-a-url')).rejects.toThrow('Invalid URL');
  });

  it('propagates network errors', async () => {
    pool.intercept({ path: '/down', method: 'GET' }).replyWithError(new Error('ECONNREFUSED'));
    await expect(client().get(`${ORIGIN}/down`)).rejects.toThrow('ECONNREFUSED');
  });
});

describe('AcmeClient directory', () => {
  const directory = {
    newNonce: `${ORIGIN}/new-nonce`,
    newAccount: `${ORIGIN}/new-account`,
    newOrder: `${ORIGIN}/new-order`,
  };

  it('uses the http dispatcher and fetches the directory once for concurrent callers', async () => {
    let fetches = 0;
    pool
      .intercept({ path: '/directory', method: 'GET' })
      .reply(() => {
        fetches++;
        return { statusCode: 200, data: directory, responseOptions: { headers: JSON_CT } };
      })
      .persist();
    const acme = new AcmeClient(`${ORIGIN}/directory`, { http: { dispatcher: agent } });
    const [a, b] = await Promise.all([acme.getDirectory(), acme.getDirectory()]);
    expect(a).toEqual(directory);
    expect(b).toBe(a);
    expect(fetches).toBe(1);
  });

  it.each([
    [
      'a JSON object without newOrder',
      JSON.stringify({ newNonce: 'x', newAccount: 'y' }),
      JSON_CT,
      ['newOrder'],
    ],
    [
      'an HTML page',
      '<html>proxy</html>',
      { 'content-type': 'text/html' },
      ['newNonce', 'newAccount', 'newOrder'],
    ],
  ])('rejects %s with DirectoryError', async (_desc, data, headers, missing) => {
    pool.intercept({ path: '/directory', method: 'GET' }).reply(200, data, { headers });
    const acme = new AcmeClient(`${ORIGIN}/directory`, { http: { dispatcher: agent } });
    const error = await acme.getDirectory().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DirectoryError);
    expect((error as DirectoryError).message).toContain(missing.join(', '));
  });

  it('does not cache a failed fetch', async () => {
    pool.intercept({ path: '/directory', method: 'GET' }).replyWithError(new Error('ECONNRESET'));
    pool
      .intercept({ path: '/directory', method: 'GET' })
      .reply(200, directory, { headers: JSON_CT });
    const acme = new AcmeClient(`${ORIGIN}/directory`, { http: { dispatcher: agent } });
    await expect(acme.getDirectory()).rejects.toThrow('ECONNRESET');
    await expect(acme.getDirectory()).resolves.toEqual(directory);
  });
});

describe('JSON bodies that do not parse (#135)', () => {
  const PROBLEM_CT = { 'content-type': 'application/problem+json' };
  it('keeps the raw text of a broken JSON body', async () => {
    pool.intercept({ path: '/x', method: 'GET' }).reply(500, '<html>bad gateway</html>', {
      headers: PROBLEM_CT,
    });
    const res = await client().get(`${ORIGIN}/x`);
    expect(res.statusCode).toBe(500);
    expect(res.body).toBe('<html>bad gateway</html>');
  });

  it('an empty JSON body is undefined', async () => {
    pool.intercept({ path: '/x', method: 'GET' }).reply(500, '', { headers: PROBLEM_CT });
    expect((await client().get(`${ORIGIN}/x`)).body).toBeUndefined();
  });
});

describe('network errors (#183)', () => {
  it('become TransportError with the code and the original cause', async () => {
    const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    pool.intercept({ path: '/dir', method: 'GET' }).replyWithError(reset);
    const err = await client()
      .get(`${ORIGIN}/dir`)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TransportError);
    expect((err as TransportError).message).toBe(`GET ${ORIGIN}/dir failed: socket hang up`);
    expect((err as TransportError).context).toMatchObject({ code: 'ECONNRESET' });
    expect((err as Error).cause).toBe(reset);
    expect(isRetryableError(err)).toBe(true);
  });

  it('the directory GET is retried after a wrapped network error', async () => {
    const reset = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    pool.intercept({ path: '/dir', method: 'GET' }).replyWithError(reset);
    pool
      .intercept({ path: '/dir', method: 'GET' })
      .reply(
        200,
        { newNonce: `${ORIGIN}/n`, newAccount: `${ORIGIN}/a`, newOrder: `${ORIGIN}/o` },
        { headers: JSON_CT },
      );
    const acme = new AcmeClient(`${ORIGIN}/dir`, { http: { dispatcher: agent } });
    await expect(acme.getDirectory()).resolves.toMatchObject({ newOrder: `${ORIGIN}/o` });
  });

  it('an abort is not wrapped', async () => {
    pool.intercept({ path: '/slow', method: 'GET' }).reply(200, 'x').delay(1000);
    const ac = new AbortController();
    const pending = client().get(`${ORIGIN}/slow`, {}, ac.signal);
    ac.abort();
    await expect(pending).rejects.not.toBeInstanceOf(TransportError);
  });
});
