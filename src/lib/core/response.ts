/**
 * Shared handling of ACME responses for the core classes.
 *
 * Internal: not exported from the package.
 */

import { createErrorFromProblem } from '../errors/factory.js';
import type { ParsedResponseData } from '../transport/http-client.js';
import type { AcmeRequestSigner } from './acme-request-signer.js';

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
export async function postAsGet<T>(signer: AcmeRequestSigner, url: string): Promise<T> {
  return expectStatus(await signer.signedPost(url, null)).body as T;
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
