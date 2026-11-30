import { AcmeHttpClient, type AcmeHttpClientOptions } from '../transport/http-client.js';
import type { AcmeDirectory } from '../types/directory.js';
import type { AcmeDirectoryEntry } from '../../directory.js';
import type { NonceOptions } from '../managers/nonce-manager.js';
import { asDirectoryUrl, type DirectoryUrl } from '../types/branded.js';
import { createErrorFromProblem } from '../errors/factory.js';
import { DirectoryError, RenewalInfoError } from '../errors/acme-operation-errors.js';
import { certificateId } from '../crypto/renewal-info.js';
import type { AcmeRenewalInfo } from '../types/renewal-info.js';
import { parseRenewalInfo } from './renewal-info.js';
import { retryIdempotent } from './response.js';

const REQUIRED_DIRECTORY_FIELDS = ['newNonce', 'newAccount', 'newOrder'] as const;

/**
 * Configuration options for AcmeClient
 *
 * Provides configuration for the ACME client, particularly for nonce management
 * which is required for anti-replay protection per RFC 8555 Section 6.5.
 */
export interface AcmeClientOptions {
  /**
   * Default NonceManager options
   *
   * These options configure the default NonceManager instance created when
   * getDirectory() is called. Individual AcmeAccount instances can override
   * these settings with their own NonceManager configuration.
   *
   * @see {@link https://datatracker.ietf.org/doc/html/rfc8555#section-6.5 | RFC 8555 Section 6.5 - Replay Protection}
   */
  nonce?: NonceOptions;
  /**
   * HTTP transport options: a custom undici `dispatcher` (private CA, proxy)
   * and `timeoutMs`.
   *
   * @example
   * ```typescript
   * import { Agent } from 'undici';
   * const client = new AcmeClient('https://ca.internal/acme/directory', {
   *   http: { dispatcher: new Agent({ connect: { ca: rootPem } }), timeoutMs: 30_000 },
   * });
   * ```
   */
  http?: AcmeHttpClientOptions;
}

/**
 * RFC 8555 compliant ACME client
 *
 * Core ACME client implementing RFC 8555 Automatic Certificate Management Environment
 * protocol. Handles directory discovery, nonce management, and basic ACME operations.
 *
 * The ACME protocol allows a client to request certificate management actions using
 * a set of JSON messages carried over HTTPS. The client authenticates to the server
 * by means of an "account key pair" and uses JWS to provide authentication of
 * request payloads, anti-replay protection, and integrity for HTTPS request URLs.
 *
 * @see {@link https://datatracker.ietf.org/doc/html/rfc8555 | RFC 8555 - ACME Protocol}
 */
export class AcmeClient {
  public readonly directoryUrl: DirectoryUrl;
  private readonly opts: AcmeClientOptions;
  private readonly http: AcmeHttpClient;

  private directory: Promise<AcmeDirectory> | undefined;

  /**
   * Create a new ACME client instance
   *
   * Creates an ACME client configured with a directory URL. The directory URL is the only
   * URL needed to configure the client, as it provides all other ACME server endpoints.
   * Per RFC 8555 Section 7.1.1, the directory object contains URLs for ACME operations.
   *
   * @param directoryUrl - ACME directory URL string (e.g., Let's Encrypt staging/production)
   * @param opts - Client configuration options including nonce management settings
   *
   * @example
   * ```typescript
   * // Using Let's Encrypt staging directory
   * const client = new AcmeClient('https://acme-staging-v02.api.letsencrypt.org/directory');
   * ```
   *
   * @see {@link https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.1 | RFC 8555 Section 7.1.1 - Directory}
   */
  constructor(directoryUrl: string, opts?: AcmeClientOptions);

  /**
   * Create a new ACME client instance
   *
   * Creates an ACME client using a pre-configured directory entry from the provider object.
   * This overload provides a convenient way to use well-known ACME servers without
   * manually specifying directory URLs.
   *
   * @param directoryEntry - Pre-configured directory entry from the provider object
   * @param opts - Client configuration options including nonce management settings
   *
   * @example
   * ```typescript
   * import { AcmeClient, provider } from 'acme-love';
   *
   * // Using a pre-configured provider entry
   * const client = new AcmeClient(provider.letsencrypt.staging);
   * ```
   *
   * @see {@link https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.1 | RFC 8555 Section 7.1.1 - Directory}
   */
  constructor(directoryEntry: AcmeDirectoryEntry, opts?: AcmeClientOptions);

  constructor(directoryUrlOrEntry: string | AcmeDirectoryEntry, opts: AcmeClientOptions = {}) {
    this.directoryUrl = asDirectoryUrl(
      typeof directoryUrlOrEntry === 'string'
        ? directoryUrlOrEntry
        : directoryUrlOrEntry.directoryUrl,
    );
    this.opts = opts;
    this.http = new AcmeHttpClient(opts.http);
  }

  /**
   * Fetch and cache ACME server directory
   *
   * Retrieves the ACME server directory object as defined in RFC 8555 Section 7.1.1.
   * The directory contains URLs for all ACME operations (newAccount, newOrder, etc.)
   * and optional metadata about the server.
   *
   * The directory is cached after the first successful fetch to avoid unnecessary
   * network requests. Per RFC 8555, the directory should be the only URL needed
   * to configure an ACME client.
   *
   * @returns Promise that resolves to the ACME directory object
   * @throws {AcmeError} When the server returns an error response
   *
   * @example
   * ```typescript
   * const directory = await client.getDirectory();
   * console.log('New account URL:', directory.newAccount);
   * console.log('Terms of service:', directory.meta?.termsOfService);
   * ```
   *
   * @see {@link https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.1 | RFC 8555 Section 7.1.1 - Directory}
   * @see {@link https://datatracker.ietf.org/doc/html/rfc8555#section-6.5 | RFC 8555 Section 6.5 - Replay Protection}
   */
  public async getDirectory(): Promise<AcmeDirectory> {
    // Cache the promise so concurrent callers share one fetch; drop it on failure
    this.directory ??= this.fetchDirectory().catch((error: unknown) => {
      this.directory = undefined;
      throw error;
    });
    return this.directory;
  }

  /**
   * Fetch ACME Renewal Information for a certificate: the window in which the
   * CA suggests renewing it. Unauthenticated GET of `renewalInfo/<certificateId>`.
   * Pass the result to `shouldRenew()`, and fetch again after `retryAfter`.
   *
   * @param certPem - The certificate to renew (PEM; the first certificate of a chain)
   * @throws {RenewalInfoError} The CA has no `renewalInfo`, the certificate has no
   *   AKI, or the response has no valid window
   * @see https://datatracker.ietf.org/doc/html/rfc9773#section-4
   */
  public async getRenewalInfo(certPem: string): Promise<AcmeRenewalInfo> {
    const directory = await this.getDirectory();
    if (!directory.renewalInfo) {
      throw RenewalInfoError.notSupported(this.directoryUrl);
    }
    // The directory is server-supplied: http.get() rejects a non-HTTPS URL
    const url = `${directory.renewalInfo}/${certificateId(certPem)}`;
    const res = await retryIdempotent(() => this.http.get(url), 'renewalInfo');
    if (res.statusCode !== 200) {
      throw createErrorFromProblem(res.body, res.headers, res.statusCode);
    }
    return parseRenewalInfo(url, res.body, res.headers);
  }

  private async fetchDirectory(): Promise<AcmeDirectory> {
    const res = await retryIdempotent(() => this.http.get(this.directoryUrl), 'directory');
    if (res.statusCode !== 200) {
      throw createErrorFromProblem(res.body, res.headers, res.statusCode);
    }

    const body = res.body;
    const fields =
      body !== null && typeof body === 'object' && !Buffer.isBuffer(body)
        ? (body as Record<string, unknown>)
        : {};
    const missing = REQUIRED_DIRECTORY_FIELDS.filter((key) => typeof fields[key] !== 'string');
    if (missing.length > 0) {
      throw DirectoryError.invalid(this.directoryUrl, missing);
    }
    const directory = body as AcmeDirectory;

    return directory;
  }

  /**
   * Get the raw HTTP client
   *
   * Returns the underlying ACME HTTP client that handles HTTPS requests to the
   * ACME server. This client is pre-configured for ACME protocol requirements
   * including proper error handling and response parsing.
   *
   * @returns The AcmeHttpClient instance used for ACME protocol communications
   *
   * @example
   * ```typescript
   * const httpClient = client.getHttp();
   * // Advanced usage: make custom requests to ACME server
   * const response = await httpClient.get('/custom-endpoint');
   * ```
   *
   * @internal Used by the request signer; not part of the public API.
   */
  public getHttp(): AcmeHttpClient {
    return this.http;
  }

  /**
   * Get the default nonce configuration options
   *
   * Returns the nonce configuration passed at client construction time.
   * These serve as defaults for per-account nonce managers.
   *
   * @internal Used by the request signer; not part of the public API.
   */
  public getDefaultNonceOptions(): NonceOptions {
    return this.opts.nonce || {};
  }
}
