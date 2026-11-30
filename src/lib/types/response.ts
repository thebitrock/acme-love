/**
 * An HTTP response as the library reads it: status, headers and the parsed
 * body (JSON object, text, bytes or undefined). Independent of the HTTP stack.
 */
export interface AcmeResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

/**
 * A JWS in flattened JSON serialization (RFC 7515 §7.2.2), as RFC 8555 uses
 * for External Account Binding (§7.3.4) and key change (§7.3.5).
 */
export interface FlattenedJws {
  protected: string;
  payload: string;
  signature: string;
}
