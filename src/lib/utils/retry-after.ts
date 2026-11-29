/**
 * Parse an HTTP `Retry-After` value into milliseconds from `now`.
 *
 * Accepts delay-seconds (`"120"`) or an HTTP-date (`"Wed, 21 Oct 2026 07:28:00 GMT"`).
 * For a header given more than once, the first value is used. Returns `null` when
 * the value is missing or unparseable; a date in the past yields `0`.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc9110#section-10.2.3
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.6
 */
export function parseRetryAfterMs(value: unknown, now: number = Date.now()): number | null {
  const raw = Array.isArray(value) ? (value as unknown[])[0] : value;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw * 1000 : null;
  }
  if (typeof raw !== 'string') return null;

  const text = raw.trim();
  if (/^\d+$/.test(text)) {
    return Number(text) * 1000;
  }
  if (!text) return null;

  const date = Date.parse(text);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/** Read `Retry-After` (any header-name case) from a header map, in milliseconds. */
export function retryAfterMsFromHeaders(
  headers: Readonly<Record<string, unknown>> | undefined,
  now: number = Date.now(),
): number | null {
  if (!headers) return null;
  const key = Object.keys(headers).find((name) => name.toLowerCase() === 'retry-after');
  return key === undefined ? null : parseRetryAfterMs(headers[key], now);
}
