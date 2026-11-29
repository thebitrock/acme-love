import type { ParsedResponseData } from '../transport/http-client.js';

/**
 * Safely read and parse response body from ACME HTTP response
 *
 * @param res - Parsed response data from HTTP client
 * @returns Parsed JSON object or null if parsing fails
 */
/**
 * Convert a PEM-encoded certificate to base64url DER encoding
 *
 * Strips PEM headers/footers, removes whitespace, and converts
 * standard base64 to base64url (RFC 4648 Section 5).
 *
 * @param pem - PEM-encoded certificate, or a chain (only the first certificate is used)
 * @returns base64url-encoded DER bytes (no padding)
 */
export function pemToBase64Url(pem: string): string {
  // Only the first PEM block: for a chain that is the leaf (RFC 8555 §7.6).
  // Plain indexOf, no regex: the input may be large and comes from the caller.
  let body = pem;
  const begin = pem.indexOf('-----BEGIN ');
  if (begin !== -1) {
    const headerEnd = pem.indexOf('-----', begin + '-----BEGIN '.length);
    const start = headerEnd === -1 ? pem.length : headerEnd + '-----'.length;
    const end = pem.indexOf('-----END ', start);
    body = pem.slice(start, end === -1 ? pem.length : end);
  }
  const base64 = body.replace(/\s/g, '');
  let length = base64.length;
  while (length > 0 && base64[length - 1] === '=') length--;
  return base64.slice(0, length).replace(/\+/g, '-').replace(/\//g, '_');
}

export async function safeReadBody(res: ParsedResponseData): Promise<object | null> {
  const body = res.body;

  try {
    if (typeof body === 'object' && body !== null) {
      if ('json' in body && typeof (body as { json: () => Promise<unknown> }).json === 'function') {
        const result = await (body as { json: () => Promise<unknown> }).json();
        return typeof result === 'object' && result !== null ? result : null;
      }

      if ('text' in body && typeof (body as { text: () => Promise<string> }).text === 'function') {
        const txt = await (body as { text: () => Promise<string> }).text();

        return JSON.parse(txt);
      }

      return body;
    }

    if (typeof body === 'string') {
      return JSON.parse(body);
    }

    return null;
  } catch {
    return null;
  }
}
