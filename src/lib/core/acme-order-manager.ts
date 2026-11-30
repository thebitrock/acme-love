/** Options for {@link AcmeOrderManager.downloadCertificate}. */
export interface DownloadCertificateOptions {
  /**
   * Common name of the issuer of the chain's topmost certificate, for example
   * `ISRG Root X1`. When the default chain does not match, the alternate chains
   * are tried in order; when none matches, the default chain is returned.
   */
  preferredChain?: string;
}

/** Issuer CN of the topmost certificate of a chain: the root the chain leads to. */
function chainRootName(pem: string): string | undefined {
  return inspectCertificate(splitPemChain(pem).at(-1) ?? pem).issuerCommonName;
}

/**
 * ACME Order Manager
 *
 * Handles the certificate order lifecycle: creation, finalization,
 * status polling, and certificate download per RFC 8555 Section 7.4.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
 */

import {
  ORDER_POLL_INTERVAL_MS,
  ORDER_POLL_TIMEOUT_MS,
  ORDER_POLL_RETRY_AFTER_MAX_MS,
  ORDER_POLL_RETRY_AFTER_MIN_MS,
} from '../constants/defaults.js';
import type { AcmeAuthorization, AcmeIdentifier, AcmeOrder } from '../types/order.js';
import { toAcmeIdentifier } from '../utils/identifiers.js';
import { linkUrls } from '../utils/link-header.js';
import { inspectCertificate, splitPemChain } from '../crypto/certificate.js';
import { asPem, type Base64UrlString, type PemString } from '../types/branded.js';
import { AUTHORIZATION_STATUS, ORDER_STATUS, type AcmeOrderStatus } from '../types/status.js';
import { createErrorFromProblem } from '../errors/factory.js';
import { AuthorizationError, OrderError } from '../errors/acme-operation-errors.js';
import { retryAfterMsFromHeaders } from '../utils/retry-after.js';
import type { AcmeRequestSigner } from './acme-request-signer.js';
import { abortableSleep, expectStatus, httpsLocation, retryIdempotent } from './response.js';

/**
 * Delay before the next order poll: the server's `Retry-After`, clamped to
 * 1–60 s, or the default interval when the header is absent.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
 */
function nextPollDelayMs(headers: Readonly<Record<string, unknown>>, intervalMs: number): number {
  const retryAfter = retryAfterMsFromHeaders(headers);
  if (retryAfter === null) {
    return intervalMs;
  }
  return Math.min(
    Math.max(retryAfter, ORDER_POLL_RETRY_AFTER_MIN_MS),
    ORDER_POLL_RETRY_AFTER_MAX_MS,
  );
}

/**
 * Polling options for {@link AcmeOrderManager.waitOrder}.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
 */
export interface WaitOrderOptions {
  /** Delay before the first poll, and between polls without `Retry-After`. Default 5000. */
  intervalMs?: number;
  /** Give up with `OrderError.timeout` after this long. Default 300 000 (5 minutes). */
  timeoutMs?: number;
  /** Stop polling: the wait rejects with `signal.reason` */
  signal?: AbortSignal;
}

/** Options for `createOrder()` */
export interface CreateOrderOptions {
  /** ARI identifier of the certificate being renewed (RFC 9773 §5) */
  replaces?: string;
  /**
   * Certificate profile, one of the directory's `meta.profiles` names
   * (draft-ietf-acme-profiles-03 §4). Omit it to let the CA choose.
   */
  profile?: string;
  /** Requested start of validity (RFC 8555 §7.4); many CAs, Let's Encrypt among them, reject it */
  notBefore?: Date | string;
  /** Requested end of validity (RFC 8555 §7.4); many CAs, Let's Encrypt among them, reject it */
  notAfter?: Date | string;
}

/** RFC 3339 timestamp for an order field. */
function timestamp(value: Date | string): string {
  return typeof value === 'string' ? value : value.toISOString();
}

/**
 * ACME Order Manager
 *
 * Manages the full order lifecycle from creation through certificate download.
 */
export class AcmeOrderManager {
  constructor(private readonly signer: AcmeRequestSigner) {}

  /**
   * Create new certificate order
   *
   * @param identifiers - DNS names, IP addresses or identifier objects; strings go
   *   through {@link toAcmeIdentifier} (IP detection, lower case, A-labels)
   * @param options.replaces - ARI identifier (`certificateId()`) of the certificate
   *   this order renews; send it only to a CA whose directory has `renewalInfo`
   * @param options.profile - Certificate profile; must be advertised in `meta.profiles`
   * @throws {OrderError} The profile is not advertised by the CA
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
   * @see https://datatracker.ietf.org/doc/html/rfc9773#section-5
   * @see https://datatracker.ietf.org/doc/draft-ietf-acme-profiles/ (draft -03 §4)
   */
  public async createOrder(
    identifiers: ReadonlyArray<string | AcmeIdentifier>,
    options: CreateOrderOptions = {},
  ): Promise<AcmeOrder> {
    const directory = await this.signer.getDirectory();

    if (options.profile !== undefined) {
      // The draft says clients SHOULD NOT request a profile the CA does not advertise
      const available = Object.keys(directory.meta?.profiles ?? {});
      if (!available.includes(options.profile)) {
        throw OrderError.unknownProfile(options.profile, available);
      }
    }

    const payload = {
      identifiers: identifiers.map(toAcmeIdentifier),
      ...(options.notBefore !== undefined && { notBefore: timestamp(options.notBefore) }),
      ...(options.notAfter !== undefined && { notAfter: timestamp(options.notAfter) }),
      ...(options.replaces !== undefined && { replaces: options.replaces }),
      ...(options.profile !== undefined && { profile: options.profile }),
    };

    const response = expectStatus(await this.signer.signedPost(directory.newOrder, payload), [201]);

    const order = response.body as AcmeOrder;
    const orderUrl = httpsLocation(response, OrderError.invalidOrderUrl);
    if (orderUrl) {
      order.url = orderUrl;
    }

    return order;
  }

  /**
   * Finalize order with CSR (base64url DER)
   *
   * @param order - Order object with finalize URL (must be in "ready" status)
   * @param csrDerBase64Url - Certificate Signing Request in base64url-encoded DER format
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
   */
  public async finalize(order: AcmeOrder, csrDerBase64Url: Base64UrlString): Promise<AcmeOrder> {
    if (!order.finalize) {
      throw OrderError.noFinalizeUrl();
    }

    const payload = { csr: csrDerBase64Url };
    const finalizedOrder = expectStatus(await this.signer.signedPost(order.finalize, payload))
      .body as AcmeOrder;
    if (order.url) {
      finalizedOrder.url = order.url;
    }
    return finalizedOrder;
  }

  /**
   * Wait for order to reach target status(es)
   *
   * `invalid` is terminal: polling stops and the server's error is thrown.
   *
   * The order body returned by a poll does not contain the order's own URL
   * (it comes from the `Location` header), so the original URL is kept for
   * every poll and re-attached to the returned order.
   *
   * Between polls the client waits for the `Retry-After` of the previous
   * poll (clamped to 1–60 s), or `intervalMs` when the server sent none.
   *
   * @param order - Order object to monitor (must have URL)
   * @param targetStatuses - Array of acceptable final statuses to wait for
   * @param options - Poll interval and overall timeout
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.3
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
   */
  public async waitOrder(
    order: AcmeOrder,
    targetStatuses: AcmeOrderStatus[],
    options: WaitOrderOptions = {},
  ): Promise<AcmeOrder> {
    const intervalMs = options.intervalMs ?? ORDER_POLL_INTERVAL_MS;
    const deadline = Date.now() + (options.timeoutMs ?? ORDER_POLL_TIMEOUT_MS);
    let currentOrder = order;
    let attempts = 0;
    const orderUrl = order.url;
    let delayMs = intervalMs;

    while (!targetStatuses.includes(currentOrder.status) && Date.now() + delayMs <= deadline) {
      if (currentOrder.status === ORDER_STATUS.INVALID) {
        throw await this.invalidOrderError(currentOrder);
      }
      if (!orderUrl) {
        throw OrderError.noOrderUrl();
      }

      await abortableSleep(delayMs, options.signal);

      const response = expectStatus(
        await this.signer.signedPost(orderUrl, null, {
          ...(options.signal !== undefined && { signal: options.signal }),
        }),
      );
      currentOrder = { ...(response.body as AcmeOrder), url: orderUrl };
      delayMs = nextPollDelayMs(response.headers, intervalMs);
      attempts++;
    }

    if (!targetStatuses.includes(currentOrder.status)) {
      if (currentOrder.status === ORDER_STATUS.INVALID) {
        throw await this.invalidOrderError(currentOrder);
      }
      throw OrderError.timeout(targetStatuses, currentOrder.status, attempts);
    }

    return currentOrder;
  }

  /**
   * Build the error for an order that reached the terminal `invalid` state.
   *
   * Uses `order.error` when present; otherwise fetches the authorizations
   * (POST-as-GET) and returns the first challenge or authorization error.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.6
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5
   */
  private async invalidOrderError(order: AcmeOrder): Promise<Error> {
    if (order.error) {
      return createErrorFromProblem(order.error);
    }

    for (const authzUrl of order.authorizations ?? []) {
      const response = await this.signer.signedPost(authzUrl, null);
      if (response.statusCode !== 200) {
        return createErrorFromProblem(response.body, response.headers, response.statusCode);
      }
      const authz = response.body as AcmeAuthorization;
      const failed = authz.challenges?.find((challenge) => challenge.error);
      if (failed?.error) {
        return createErrorFromProblem(failed.error);
      }
      if (authz.status === AUTHORIZATION_STATUS.INVALID) {
        return AuthorizationError.invalid(authz.identifier.value);
      }
    }

    return OrderError.invalid(order.url);
  }

  /**
   * Download certificate from finalized order
   *
   * @param order - Finalized order with certificate URL (status must be "valid")
   * @param options.preferredChain - Pick the chain whose root issuer has this common name
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4.2
   */
  public async downloadCertificate(
    order: AcmeOrder,
    options: DownloadCertificateOptions = {},
  ): Promise<PemString> {
    const { pem, alternates } = await this.fetchChain(this.certificateUrl(order));
    const preferred = options.preferredChain;
    if (preferred === undefined || chainRootName(pem) === preferred) {
      return pem;
    }
    for (const url of alternates) {
      const alternate = (await this.fetchChain(url)).pem;
      if (chainRootName(alternate) === preferred) {
        return alternate;
      }
    }
    return pem; // no chain matches: keep the default, as certbot does
  }

  /**
   * Every chain the CA offers for the certificate: the default first, then the
   * alternates from `Link: rel="alternate"` headers.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4.2
   */
  public async listChains(order: AcmeOrder): Promise<PemString[]> {
    const { pem, alternates } = await this.fetchChain(this.certificateUrl(order));
    const chains = [pem];
    for (const url of alternates) {
      chains.push((await this.fetchChain(url)).pem);
    }
    return chains;
  }

  private certificateUrl(order: AcmeOrder): string {
    if (!order.certificate) {
      throw OrderError.noCertificateUrl();
    }
    return order.certificate;
  }

  /** One chain plus the alternate URLs it links to. */
  private async fetchChain(url: string): Promise<{ pem: PemString; alternates: string[] }> {
    const response = await retryIdempotent(() => this.signer.signedPost(url, null), 'certificate');
    const body = expectStatus(response).body;
    // application/pem-certificate-chain (RFC 8555 §9.1); brand only what looks like PEM
    const pem = Buffer.isBuffer(body) ? body.toString('utf8') : body;
    if (typeof pem !== 'string' || !pem.includes('-----BEGIN CERTIFICATE-----')) {
      throw OrderError.invalidCertificate(url);
    }
    // Server-supplied URLs; the transport refuses anything but HTTPS
    return { pem: asPem(pem), alternates: linkUrls(response.headers, 'alternate', url) };
  }
}
