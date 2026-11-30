import type { AcmeRenewalInfo } from '../types/renewal-info.js';
import { RenewalInfoError } from '../errors/acme-operation-errors.js';
import { retryAfterMsFromHeaders } from '../utils/retry-after.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DEFAULT_RETRY_MS = 6 * 60 * MINUTE_MS;

/**
 * Validate a renewalInfo response body. A window whose end is not after its
 * start is invalid and is treated as no response (RFC 9773 §4.2).
 *
 * @see https://datatracker.ietf.org/doc/html/rfc9773#section-4.2
 * @see https://datatracker.ietf.org/doc/html/rfc9773#section-4.3
 */
export function parseRenewalInfo(
  url: string,
  body: unknown,
  headers: Readonly<Record<string, unknown>>,
  now: number = Date.now(),
): AcmeRenewalInfo {
  const fields = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const window =
    fields.suggestedWindow !== null && typeof fields.suggestedWindow === 'object'
      ? (fields.suggestedWindow as Record<string, unknown>)
      : {};
  const start = typeof window.start === 'string' ? new Date(window.start) : new Date(NaN);
  const end = typeof window.end === 'string' ? new Date(window.end) : new Date(NaN);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw RenewalInfoError.invalid(url);
  }

  const retryMs = retryAfterMsFromHeaders(headers, now);
  const delay =
    retryMs === null ? DEFAULT_RETRY_MS : Math.min(Math.max(retryMs, MINUTE_MS), DAY_MS);

  return {
    suggestedWindow: { start, end },
    ...(typeof fields.explanationURL === 'string' && { explanationURL: fields.explanationURL }),
    retryAfter: new Date(now + delay),
  };
}

/**
 * Whether to renew now: picks a uniformly random instant inside the suggested
 * window and answers true once it has passed (true after the window ends,
 * false before it starts).
 *
 * @param random - A number in [0, 1); pass a stored value to keep the chosen
 *   instant stable between checks
 * @see https://datatracker.ietf.org/doc/html/rfc9773#section-4.2
 */
export function shouldRenew(
  info: Pick<AcmeRenewalInfo, 'suggestedWindow'>,
  now: Date = new Date(),
  random: number = Math.random(),
): boolean {
  const { start, end } = info.suggestedWindow;
  const at = start.getTime() + random * (end.getTime() - start.getTime());
  return now.getTime() >= at;
}
