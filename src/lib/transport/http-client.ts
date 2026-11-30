import { getGlobalDispatcher, type Dispatcher } from 'undici';
import { debugHttp } from '../utils/debug.js';
import { buildUserAgent } from '../utils/user-agent.js';
import { AcmeOperationError, TransportError } from '../errors/acme-operation-errors.js';

// Extend ResponseData with parsed body
export interface ParsedResponseData extends Omit<Dispatcher.ResponseData, 'body'> {
  body: unknown;
}

/**
 * RFC 8555 compliant HTTP transport layer
 *
 * High-performance HTTP client specifically designed for ACME protocol communication.
 * Features:
 * - Automatic User-Agent injection
 * - Content-type aware body parsing (JSON, text, binary)
 * - Comprehensive debug logging
 * - Support for JSON, text, and binary responses
 * - Optimized for ACME protocol requirements
 * - Undici-based for maximum performance
 */
/** Headers that should be redacted in debug output to prevent sensitive data leakage. */
const REDACTED_HEADERS = new Set(['replay-nonce', 'authorization']);

function redactHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string | string[] | undefined> {
  const redacted: Record<string, string | string[] | undefined> = {};
  for (const [key, value] of Object.entries(headers)) {
    redacted[key] = REDACTED_HEADERS.has(key.toLowerCase()) ? '[REDACTED]' : value;
  }
  return redacted;
}

/**
 * HTTP options for {@link AcmeHttpClient} (and `AcmeClientOptions.http`)
 */
export interface AcmeHttpClientOptions {
  /**
   * undici Dispatcher for every request: an `Agent` with a custom CA
   * (`new Agent({ connect: { ca } })`) for private ACME servers, a
   * `ProxyAgent`, or a `MockAgent` in tests. Defaults to undici's global dispatcher.
   */
  dispatcher?: Dispatcher;
  /**
   * Timeout in ms for receiving the response headers, and again for each pause
   * while reading the body. Defaults to undici's (300 s each).
   */
  timeoutMs?: number;
}

type ResponseHeaders = Record<string, string | string[] | undefined>;

export class AcmeHttpClient {
  private static userAgent = buildUserAgent();

  /** Max response size for JSON/problem and binary responses (1 MB). */
  private static readonly MAX_JSON_SIZE = 1 * 1024 * 1024;
  /** Max response size for text/PEM responses (10 MB). */
  private static readonly MAX_TEXT_SIZE = 10 * 1024 * 1024;

  private readonly opts: AcmeHttpClientOptions;

  constructor(opts: AcmeHttpClientOptions = {}) {
    this.opts = opts;
  }

  private static ensureHttps(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (e) {
      throw TransportError.invalidUrl(url, e);
    }
    if (parsed.protocol !== 'https:') throw TransportError.insecureUrl(url, parsed.protocol);
  }

  public async get(
    url: string,
    headers: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<ParsedResponseData> {
    return this.request('GET', url, headers, undefined, signal);
  }

  /** @param signal - aborts the request in flight; it rejects with `signal.reason` */
  public async post<T>(
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<Omit<Dispatcher.ResponseData, 'body'> & { body: T }> {
    const res = await this.request('POST', url, headers, AcmeHttpClient.serialize(body), signal);
    return res as Omit<Dispatcher.ResponseData, 'body'> & { body: T };
  }

  public async head(
    url: string,
    headers: Record<string, string> = {},
  ): Promise<Omit<Dispatcher.ResponseData, 'body'> & { body: void }> {
    const res = await this.request('HEAD', url, headers);
    return { ...res, body: undefined };
  }

  private async request(
    method: 'GET' | 'POST' | 'HEAD',
    url: string,
    headers: Record<string, string>,
    body?: string | Uint8Array | null,
    signal?: AbortSignal,
  ): Promise<ParsedResponseData> {
    AcmeHttpClient.ensureHttps(url);
    const finalHeaders = { ...headers };
    if (!Object.keys(finalHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
      finalHeaders['User-Agent'] = AcmeHttpClient.userAgent;
    }
    if (body === undefined) {
      debugHttp('%s %s init headers=%j', method, url, finalHeaders);
    } else {
      debugHttp(
        '%s %s init headers=%j body=%j',
        method,
        url,
        finalHeaders,
        this.describeBodyForDebug(body),
      );
    }
    const start = Date.now();

    try {
      const { dispatcher = getGlobalDispatcher(), timeoutMs } = this.opts;
      const { origin, pathname, search } = new URL(url);
      // Call the dispatcher directly: undici's top-level request() forwards a
      // `dispatcher` key that Agents from undici 8+ reject.
      const res = await dispatcher.request({
        origin,
        path: `${pathname}${search}`,
        method,
        headers: finalHeaders,
        ...(body !== undefined && { body }),
        ...(signal !== undefined && { signal }),
        ...(timeoutMs !== undefined && { headersTimeout: timeoutMs, bodyTimeout: timeoutMs }),
      });
      debugHttp(
        '%s %s response status=%d durationMs=%d content-type=%s headers=%j',
        method,
        url,
        res.statusCode,
        Date.now() - start,
        res.headers['content-type'],
        redactHeaders(res.headers),
      );

      this.logRateLimit(method, url, res.statusCode, res.headers);

      if (method === 'HEAD') {
        await res.body.dump();
        return { ...res, body: undefined };
      }
      const data = await this.parseResponseBody(res.headers, res.body);
      debugHttp('%s %s response body=%j', method, url, data);
      return { ...res, body: data };
    } catch (err) {
      debugHttp('%s %s error: %s', method, url, (err as Error).message);
      // An abort stays an abort (the caller asked for it); our own errors pass as they are
      if (signal?.aborted || err instanceof AcmeOperationError) throw err;
      throw TransportError.network(method, url, err);
    }
  }

  private static serialize(body: unknown): string | Uint8Array | null {
    if (body === undefined || body === null) return null;
    if (typeof body === 'string' || body instanceof Uint8Array) return body;
    if (body instanceof ArrayBuffer) return new Uint8Array(body);
    return JSON.stringify(body);
  }

  /** Read the body, failing as soon as it exceeds `maxBytes` (chunked responses included). */
  private async readLimited(
    body: Dispatcher.ResponseData['body'],
    maxBytes: number,
  ): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buf.length;
      if (total > maxBytes) {
        body.destroy();
        throw TransportError.bodyTooLarge(maxBytes);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }

  private async parseResponseBody(
    headers: ResponseHeaders,
    body: Dispatcher.ResponseData['body'],
  ): Promise<unknown> {
    const rawCt = headers['content-type'];
    const ct = (Array.isArray(rawCt) ? rawCt[0] : rawCt)?.toLowerCase() ?? '';

    if (ct.includes('application/json') || ct.includes('application/problem+json')) {
      const text = (await this.readLimited(body, AcmeHttpClient.MAX_JSON_SIZE)).toString('utf8');
      if (text.trim() === '') return undefined;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        // Untrusted body (a proxy's HTML page, a truncated reply): keep the text so the
        // error reports it with the HTTP status instead of a bare SyntaxError.
        return text;
      }
    }
    if (ct.startsWith('text/') || ct.includes('application/pem-certificate-chain')) {
      return (await this.readLimited(body, AcmeHttpClient.MAX_TEXT_SIZE)).toString('utf8');
    }
    // Binary fallback
    return this.readLimited(body, AcmeHttpClient.MAX_JSON_SIZE);
  }

  private logRateLimit(
    method: string,
    url: string,
    statusCode: number,
    headers: Record<string, string | string[] | undefined>,
  ): void {
    if (statusCode === 429 || statusCode === 503) {
      const retryAfter = headers['retry-after'] || headers['Retry-After'];
      debugHttp(
        'RATE LIMIT DETECTED: %s %s status=%d retry-after=%s',
        method,
        url,
        statusCode,
        retryAfter || 'NOT_SET',
      );
    }
  }

  private describeBodyForDebug(body: string | Uint8Array | null): unknown {
    if (body === null) return { type: 'null' };
    if (typeof body === 'string') {
      return {
        type: 'string',
        length: body.length,
        preview: body.length > 120 ? body.slice(0, 120) + '…' : body,
      };
    }
    if (body instanceof Uint8Array) {
      // Covers Buffer too since Buffer extends Uint8Array in Node.js
      const isBuffer = typeof Buffer !== 'undefined' && body instanceof Buffer;
      return { type: isBuffer ? 'buffer' : 'uint8array', length: body.length };
    }
    return { type: typeof body };
  }
}
