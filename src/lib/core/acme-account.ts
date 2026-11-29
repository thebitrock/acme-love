/**
 * RFC 8555 ACME Account Management
 *
 * Facade that composes request signing, order management, and challenge solving
 * into a unified API for ACME certificate lifecycle operations.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555
 */

import type { FlattenedJWS } from 'jose';
import type { AcmeClient } from './acme-client.js';
import {
  AcmeRequestSigner,
  type AccountKeys,
  type ExternalAccountBinding,
  type RateLimitRetryOptions,
} from './acme-request-signer.js';
import { AcmeOrderManager } from './acme-order-manager.js';
import { AcmeChallengeSolver, type ChallengePreparation } from './acme-challenge-solver.js';
import type { NonceManagerOptions } from '../managers/nonce-manager.js';
import type {
  AcmeOrder,
  AcmeOrderStatus,
  AcmeAuthorization,
  AcmeChallenge,
} from '../types/order.js';
import type { AcmeDirectory } from '../types/directory.js';
import { createErrorFromProblem } from '../errors/factory.js';
import { AccountError } from '../errors/acme-operation-errors.js';
import { pemToBase64Url } from '../utils/index.js';

// Re-export types that were originally defined here
export type {
  AccountKeys,
  ExternalAccountBinding,
  RateLimitRetryOptions,
} from './acme-request-signer.js';
export type { ChallengePreparation } from './acme-challenge-solver.js';

/**
 * Payload for ACME account registration
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3
 */
export interface AcmeAccountRegistrationPayload {
  /** One or more contact email addresses (may include or omit mailto:) */
  contact: string[] | string;
  /** Explicit ToS agreement (must be true) */
  termsOfServiceAgreed: true;
}

/**
 * Configuration options for ACME account operations
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3
 */
export interface AcmeAccountOptions {
  /** Pre-existing account kid (if account already registered) */
  kid?: string;
  /** Per-account NonceManager overrides */
  nonce?: Partial<NonceManagerOptions>;
  /** External account binding for CAs that require it */
  externalAccountBinding?: ExternalAccountBinding;
  /** Opt-in wait-and-retry for 429/503 responses (off by default) */
  retry?: RateLimitRetryOptions;
  /** @internal Test-only: inject a pre-built request signer */
  _signer?: AcmeRequestSigner;
  /** @internal Test-only: inject a pre-built order manager */
  _orders?: AcmeOrderManager;
  /** @internal Test-only: inject a pre-built challenge solver */
  _challenges?: AcmeChallengeSolver;
}

/**
 * RFC 8555 ACME Account Manager
 *
 * Unified facade for all ACME account operations including registration,
 * order management, challenge solving, and certificate download.
 *
 * @example
 * ```typescript
 * const account = new AcmeAccount(client, keys, { kid: accountUrl });
 *
 * const order = await account.createOrder(['example.com']);
 * await account.solveDns01(order, {
 *   setDns: async (prep) => { ... },
 *   waitFor: async (prep) => { ... }
 * });
 *
 * const finalOrder = await account.finalize(order, csrDerBase64Url);
 * const cert = await account.downloadCertificate(finalOrder);
 * ```
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555
 */
export class AcmeAccount {
  private readonly signer: AcmeRequestSigner;
  private readonly orders: AcmeOrderManager;
  private readonly challenges: AcmeChallengeSolver;
  private readonly opts: AcmeAccountOptions;

  constructor(client: AcmeClient, keys: AccountKeys, opts: AcmeAccountOptions = {}) {
    this.opts = opts;
    this.signer =
      opts._signer ??
      new AcmeRequestSigner(client, keys, {
        ...(opts.kid !== undefined && { kid: opts.kid }),
        ...(opts.nonce !== undefined && { nonce: opts.nonce }),
        ...(opts.retry !== undefined && { retry: opts.retry }),
      });
    this.orders = opts._orders ?? new AcmeOrderManager(this.signer);
    this.challenges = opts._challenges ?? new AcmeChallengeSolver(this.signer, this.orders);

    // Late-bind so subclass overrides of getAuthorization are respected
    // by the internal challenge solve loop
    this.challenges.resolveAuthorization = (url) => this.getAuthorization(url);
  }

  /** Account key pair */
  public get keys(): AccountKeys {
    return this.signer.keys;
  }

  /** Account key identifier (set after registration) */
  public get kid(): string | undefined {
    return this.signer.kid || undefined;
  }

  public set kid(value: string) {
    this.signer.kid = value;
  }

  /** Get the ACME directory for this account's client */
  public async getDirectory(): Promise<AcmeDirectory> {
    return this.signer.getDirectory();
  }

  /**
   * Register new ACME account or update existing account
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3
   */
  public async register({
    contact,
    termsOfServiceAgreed,
  }: AcmeAccountRegistrationPayload): Promise<{
    accountUrl: string;
    account: Record<string, unknown>;
  }> {
    const directory = await this.getDirectory();
    const contactsArray = Array.isArray(contact) ? contact : [contact];
    const payload: {
      contact: string[];
      termsOfServiceAgreed: true;
      externalAccountBinding?: FlattenedJWS;
    } = {
      contact: contactsArray.map((email) =>
        email.startsWith('mailto:') ? email : `mailto:${email}`,
      ),
      termsOfServiceAgreed,
    };

    if (this.opts.externalAccountBinding) {
      payload.externalAccountBinding = await this.signer.createExternalAccountBindingJws(
        this.opts.externalAccountBinding,
        directory.newAccount,
      );
    }

    const response = await this.signer.signedPost(directory.newAccount, payload, true);

    if (response.statusCode !== 200 && response.statusCode !== 201) {
      throw createErrorFromProblem(response.body, response.headers);
    }

    const accountUrl = response.headers.location as string;
    if (!accountUrl) {
      throw AccountError.noAccountUrl();
    }
    try {
      const parsed = new URL(accountUrl);
      if (parsed.protocol !== 'https:') {
        throw new Error('non-HTTPS');
      }
    } catch {
      throw new Error(`Invalid account URL in Location header: "${accountUrl}"`);
    }

    this.signer.kid = accountUrl;

    return {
      accountUrl,
      account: response.body as Record<string, unknown>,
    };
  }

  /**
   * Get account information via POST-as-GET
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.2
   */
  public async getAccount(): Promise<Record<string, unknown>> {
    if (!this.signer.kid) {
      throw AccountError.notRegistered();
    }

    const response = await this.signer.signedPost(this.signer.kid, null);

    if (response.statusCode !== 200) {
      throw createErrorFromProblem(response.body, response.headers);
    }

    return response.body as Record<string, unknown>;
  }

  /**
   * Authenticated resource access via POST-as-GET
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.3
   */
  public async fetch<T>(url: string): Promise<T> {
    const response = await this.signer.signedPost(url, null);

    if (response.statusCode !== 200) {
      throw createErrorFromProblem(response.body, response.headers);
    }

    return response.body as T;
  }

  /**
   * Compute Key Authorization per RFC 8555 Section 8.1
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-8.1
   */
  public async keyAuthorization(token: string): Promise<string> {
    return this.signer.keyAuthorization(token);
  }

  // --- Order management (delegated to AcmeOrderManager) ---

  public async createOrder(identifiers: string[]): Promise<AcmeOrder> {
    return this.orders.createOrder(identifiers);
  }

  public async finalize(order: AcmeOrder, csrDerBase64Url: string): Promise<AcmeOrder> {
    return this.orders.finalize(order, csrDerBase64Url);
  }

  public async waitOrder(order: AcmeOrder, targetStatuses: AcmeOrderStatus[]): Promise<AcmeOrder> {
    return this.orders.waitOrder(order, targetStatuses);
  }

  public async downloadCertificate(order: AcmeOrder): Promise<string> {
    return this.orders.downloadCertificate(order);
  }

  /**
   * Revoke a certificate
   *
   * @param certificatePem - PEM-encoded certificate (full chain or leaf only)
   * @param reason - Optional RFC 5280 CRL reason code (0-5)
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.6
   */
  public async revokeCertificate(certificatePem: string, reason?: number): Promise<void> {
    const directory = await this.getDirectory();
    const derBase64Url = pemToBase64Url(certificatePem);

    const payload: Record<string, unknown> = { certificate: derBase64Url };
    if (reason !== undefined) {
      payload.reason = reason;
    }

    const response = await this.signer.signedPost(directory.revokeCert, payload);

    if (response.statusCode !== 200) {
      throw createErrorFromProblem(response.body, response.headers);
    }
  }

  // --- Challenge solving (delegated to AcmeChallengeSolver) ---

  public async getAuthorization(authzUrl: string): Promise<AcmeAuthorization> {
    const response = await this.signer.signedPost(authzUrl, null);

    if (response.statusCode !== 200) {
      throw createErrorFromProblem(response.body, response.headers);
    }

    return response.body as AcmeAuthorization;
  }

  public async getChallenge(challengeUrl: string): Promise<AcmeChallenge> {
    return this.challenges.getChallenge(challengeUrl);
  }

  public async acceptChallenge(challengeUrl: string): Promise<AcmeChallenge> {
    return this.challenges.acceptChallenge(challengeUrl);
  }

  public async solveDns01(
    order: AcmeOrder,
    opts: {
      waitFor: (preparation: ChallengePreparation) => Promise<void>;
      setDns: (preparation: ChallengePreparation) => Promise<void>;
    },
  ): Promise<AcmeOrder> {
    return this.challenges.solveDns01(order, opts);
  }

  public async solveHttp01(
    order: AcmeOrder,
    opts: {
      waitFor: (preparation: ChallengePreparation) => Promise<void>;
      setHttp: (preparation: ChallengePreparation) => Promise<void>;
    },
  ): Promise<AcmeOrder> {
    return this.challenges.solveHttp01(order, opts);
  }
}
