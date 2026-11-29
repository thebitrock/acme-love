/**
 * Shared handling of ACME responses for the core classes.
 *
 * Internal: not exported from the package.
 */

import { createErrorFromProblem } from '../errors/factory.js';
import type { ParsedResponseData } from '../transport/http-client.js';
import { isRetryableError, withRetry } from '../transport/retry.js';

/** The part of AcmeRequestSigner used here (no import: acme-client uses this module) */
interface SignedPoster {
  signedPost(url: string, payload: null): Promise<ParsedResponseData>;
}

/**
 * Return the response when its status is one of `ok`; otherwise throw the
 * server's problem document as a typed error.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.7
 */
export function expectStatus(
  response: ParsedResponseData,
  ok: readonly number[] = [200],
): ParsedResponseData {
  if (!ok.includes(response.statusCode)) {
    throw createErrorFromProblem(response.body, response.headers, response.statusCode);
  }
  return response;
}

/**
 * Authenticated read (POST-as-GET) that returns the response body.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.3
 */
export async function postAsGet<T>(signer: SignedPoster, url: string): Promise<T> {
  return expectStatus(await signer.signedPost(url, null)).body as T;
}

/**
 * Run an idempotent read, retrying network errors and 408/429/5xx responses
 * with backoff (`Retry-After` honoured). After the last attempt the error, or
 * the server's problem as a typed error, is thrown.
 *
 * Only for requests that are safe to repeat: the directory GET and
 * POST-as-GET downloads. Each signed attempt gets a fresh nonce.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.6
 */
export async function retryIdempotent(
  read: () => Promise<ParsedResponseData>,
  context: string,
): Promise<ParsedResponseData> {
  return withRetry(
    async () => {
      const response = await read();
      if (isRetryableError({ statusCode: response.statusCode })) {
        throw Object.assign(
          createErrorFromProblem(response.body, response.headers, response.statusCode),
          { statusCode: response.statusCode, headers: response.headers },
        );
      }
      return response;
    },
    {},
    context,
  );
}

/**
 * Resolve after `ms`, or reject with `signal.reason` as soon as it aborts.
 */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The `Location` header of a response, which must be an absolute HTTPS URL.
 * Returns `undefined` when the header is absent and throws `onInvalid(url)`
 * when it is not an HTTPS URL.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
 */
export function httpsLocation(
  response: ParsedResponseData,
  onInvalid: (url: string) => Error,
): string | undefined {
  const raw = response.headers.location;
  const location = Array.isArray(raw) ? raw[0] : raw;
  if (!location) {
    return undefined;
  }
  if (!URL.canParse(location) || new URL(location).protocol !== 'https:') {
    throw onInvalid(location);
  }
  return location;
}
