/**
 * RFC 8555 ACME Account Management
 *
 * Facade that composes request signing, order management, and challenge solving
 * into a unified API for ACME certificate lifecycle operations.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555
 */

import type { AcmeAccountObject } from '../types/account.js';
import type { FlattenedJws } from '../types/response.js';
import {
  asAccountUrl,
  type AccountUrl,
  type Base64UrlString,
  type PemString,
} from '../types/branded.js';
import type { AcmeClient } from './acme-client.js';
import {
  AcmeRequestSigner,
  type AccountKeys,
  type ExternalAccountBinding,
  type RateLimitRetryOptions,
} from './acme-request-signer.js';
import {
  AcmeOrderManager,
  type CreateOrderOptions,
  type DownloadCertificateOptions,
  type WaitOrderOptions,
} from './acme-order-manager.js';
import {
  AcmeChallengeSolver,
  type SolveDns01Options,
  type SolveHttp01Options,
  type SolveTlsAlpn01Options,
  type SolveDnsPersist01Options,
  type SolveCustomChallengeOptions,
} from './acme-challenge-solver.js';
import {
  createAcmeCsr,
  exportPrivateKeyPem,
  type AcmeCertificateAlgorithm,
  type AcmeCryptoKeyPair,
} from '../crypto/csr.js';
import type { NonceOptions } from '../managers/nonce-manager.js';
import type {
  AcmeIdentifier,
  AcmeOrder,
  AcmeOrderStatus,
  AcmeAuthorization,
  AcmeChallenge,
} from '../types/order.js';
import type { AcmeDirectory } from '../types/directory.js';
import { expectStatus, httpsLocation, postAsGet } from './response.js';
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
  /**
   * Contact email addresses (with or without `mailto:`). Optional: Let's Encrypt
   * no longer stores them, and an empty list or no field is valid (RFC 8555 §7.3).
   */
  contact?: string[] | string;
  /** Explicit ToS agreement (must be true) */
  termsOfServiceAgreed: true;
}

/** Challenge for `obtainCertificate()`: the type plus that solver's callbacks */
export type ObtainCertificateChallenge =
  | ({ type: 'dns-01' } & Omit<SolveDns01Options, 'signal'>)
  | ({ type: 'http-01' } & Omit<SolveHttp01Options, 'signal'>)
  | ({ type: 'tls-alpn-01' } & Omit<SolveTlsAlpn01Options, 'signal'>);

/** Options for {@link AcmeAccount.obtainCertificate} */
export interface ObtainCertificateOptions {
  /**
   * DNS names and/or IP addresses (RFC 8738) for the certificate; the first DNS
   * name becomes the CN when it fits
   */
  identifiers: string[];
  /** How to answer the authorizations */
  challenge: ObtainCertificateChallenge;
  /** Certificate key algorithm. Default: ECDSA P-256 */
  key?: AcmeCertificateAlgorithm;
  /** Register the account first when it has no `kid` yet */
  register?: AcmeAccountRegistrationPayload;
  /** Certificate profile (see `createOrder`) */
  profile?: string;
  /** ARI identifier of the certificate being renewed (see `createOrder`) */
  replaces?: string;
  /** Polling of the order after the challenges and after finalize */
  poll?: WaitOrderOptions;
  /** Pick an alternate chain by its root issuer's common name; see `downloadCertificate()` */
  preferredChain?: string;
  /** Cancel: passed to the challenge solve and to every order poll */
  signal?: AbortSignal;
}

/** Result of {@link AcmeAccount.obtainCertificate} */
export interface ObtainCertificateResult {
  /** Certificate chain (PEM), leaf first */
  certificate: PemString;
  /** The certificate's private key, PKCS#8 PEM. Store it with restricted permissions. */
  privateKey: PemString;
  /** The final order (status `valid`) */
  order: AcmeOrder;
}

const DEFAULT_CERT_KEY: AcmeCertificateAlgorithm = {
  kind: 'ec',
  namedCurve: 'P-256',
  hash: 'SHA-256',
};

/**
 * Configuration options for ACME account operations
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3
 */
export interface AcmeAccountOptions {
  /** Pre-existing account kid (if account already registered) */
  kid?: AccountUrl;
  /** Per-account nonce pool settings */
  nonce?: NonceOptions;
  /** External account binding for CAs that require it */
  externalAccountBinding?: ExternalAccountBinding;
  /** Opt-in wait-and-retry for 429/503 responses (off by default) */
  retry?: RateLimitRetryOptions;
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
/** `mailto:` URIs for contact addresses (RFC 8555 §7.3). */
function contactUris(contact: string[] | string): string[] {
  return (Array.isArray(contact) ? contact : [contact]).map((email) =>
    email.startsWith('mailto:') ? email : `mailto:${email}`,
  );
}

/** Body of a revocation request (RFC 8555 §7.6). */
function revocationPayload(certificatePem: string, reason?: number): Record<string, unknown> {
  return {
    certificate: pemToBase64Url(certificatePem),
    ...(reason !== undefined && { reason }),
  };
}

export class AcmeAccount {
  private readonly client: AcmeClient;
  private readonly signer: AcmeRequestSigner;
  private readonly orders: AcmeOrderManager;
  private readonly challenges: AcmeChallengeSolver;
  private readonly opts: AcmeAccountOptions;

  constructor(client: AcmeClient, keys: AccountKeys, opts: AcmeAccountOptions = {}) {
    this.opts = opts;
    this.client = client;
    this.signer = new AcmeRequestSigner(client, keys, {
      ...(opts.kid !== undefined && { kid: opts.kid }),
      ...(opts.nonce !== undefined && { nonce: opts.nonce }),
      ...(opts.retry !== undefined && { retry: opts.retry }),
    });
    this.orders = new AcmeOrderManager(this.signer);
    this.challenges = new AcmeChallengeSolver(this.signer, this.orders);
  }

  /** Account key pair */
  public get keys(): AccountKeys {
    return this.signer.keys;
  }

  /** Account key identifier (set after registration) */
  public get kid(): AccountUrl | undefined {
    return this.signer.kid;
  }

  public set kid(value: AccountUrl) {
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
    accountUrl: AccountUrl;
    account: AcmeAccountObject;
  }> {
    const directory = await this.getDirectory();
    const payload: {
      contact?: string[];
      termsOfServiceAgreed: true;
      externalAccountBinding?: FlattenedJws;
    } = {
      ...(contact !== undefined && { contact: contactUris(contact) }),
      termsOfServiceAgreed,
    };

    if (this.opts.externalAccountBinding) {
      payload.externalAccountBinding = await this.signer.createExternalAccountBindingJws(
        this.opts.externalAccountBinding,
        directory.newAccount,
      );
    }

    const response = expectStatus(
      await this.signer.signedPost(directory.newAccount, payload, { forceJwk: true }),
      [200, 201],
    );

    const accountUrl = httpsLocation(response, AccountError.invalidAccountUrl);
    if (!accountUrl) {
      throw AccountError.noAccountUrl();
    }

    this.signer.kid = asAccountUrl(accountUrl);

    return {
      accountUrl: this.signer.kid,
      account: response.body as AcmeAccountObject,
    };
  }

  /**
   * Find the existing account for this key without creating one: `newAccount`
   * with `onlyReturnExisting`. Sets {@link kid} on success.
   *
   * @throws {AccountDoesNotExistError} No account uses this key
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.1
   */
  public async findAccount(): Promise<{ accountUrl: AccountUrl; account: AcmeAccountObject }> {
    const directory = await this.getDirectory();
    const response = expectStatus(
      await this.signer.signedPost(
        directory.newAccount,
        { onlyReturnExisting: true },
        { forceJwk: true },
      ),
      [200],
    );
    const accountUrl = httpsLocation(response, AccountError.invalidAccountUrl);
    if (!accountUrl) {
      throw AccountError.noAccountUrl();
    }
    this.signer.kid = asAccountUrl(accountUrl);
    return { accountUrl: this.signer.kid, account: response.body as AcmeAccountObject };
  }

  /**
   * Replace the account's contact addresses; an empty list removes them all.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.2
   */
  public async updateAccount({
    contact,
  }: {
    contact: string[] | string;
  }): Promise<AcmeAccountObject> {
    return this.postToAccount({ contact: contactUris(contact) });
  }

  /**
   * Deactivate the account. This cannot be undone: the CA rejects every later
   * request signed with this key.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.6
   */
  public async deactivate(): Promise<AcmeAccountObject> {
    return this.postToAccount({ status: 'deactivated' });
  }

  /**
   * Change the account key. After the server accepts the change, every request,
   * including key authorizations, uses `newKeys`.
   *
   * Store `newKeys` durably before calling: the CA switches at once, and a
   * caller that loses the new key after a successful change keeps only an old
   * key the CA no longer accepts.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.5
   */
  public async rolloverKey(newKeys: AccountKeys): Promise<void> {
    if (!this.signer.kid) {
      throw AccountError.notRegistered();
    }
    const { keyChange } = await this.getDirectory();
    if (!keyChange) throw AccountError.notSupported('keyChange');
    const inner = await this.signer.createKeyChangeJws(newKeys, keyChange);
    expectStatus(await this.signer.signedPost(keyChange, { ...inner }), [200]);
    this.signer.replaceKeys(newKeys);
  }

  /**
   * Deactivate an authorization, for example one for a name you no longer control.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5.2
   */
  public async deactivateAuthorization(authzUrl: string): Promise<AcmeAuthorization> {
    const response = expectStatus(
      await this.signer.signedPost(authzUrl, { status: 'deactivated' }),
      [200],
    );
    return response.body as AcmeAuthorization;
  }

  private async postToAccount(payload: Record<string, unknown>): Promise<AcmeAccountObject> {
    if (!this.signer.kid) {
      throw AccountError.notRegistered();
    }
    const response = expectStatus(await this.signer.signedPost(this.signer.kid, payload), [200]);
    return response.body as AcmeAccountObject;
  }

  /**
   * Get account information via POST-as-GET
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.2
   */
  public async getAccount(): Promise<AcmeAccountObject> {
    if (!this.signer.kid) {
      throw AccountError.notRegistered();
    }

    return postAsGet<AcmeAccountObject>(this.signer, this.signer.kid);
  }

  /**
   * Authenticated resource access via POST-as-GET
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.3
   */
  public async fetch<T>(url: string): Promise<T> {
    return postAsGet<T>(this.signer, url);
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

  /**
   * Create an order. Strings are DNS names or IP addresses (RFC 8738).
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
   */
  public async createOrder(
    identifiers: ReadonlyArray<string | AcmeIdentifier>,
    options: CreateOrderOptions = {},
  ): Promise<AcmeOrder> {
    return this.orders.createOrder(identifiers, options);
  }

  /**
   * Issue a certificate in one call: register (if `register` is given and the
   * account has no `kid`), create the order, solve the challenges, create a
   * key and CSR, finalize, wait for `valid` and download the chain.
   *
   * @example
   * ```ts
   * const { certificate, privateKey } = await account.obtainCertificate({
   *   identifiers: ['example.com', '*.example.com'],
   *   challenge: { type: 'dns-01', setDns, waitFor, cleanup },
   *   register: { contact: 'admin@example.com', termsOfServiceAgreed: true },
   * });
   * ```
   * @throws {AccountError} The account has no `kid` and `register` was not given
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4
   */
  public async obtainCertificate(opts: ObtainCertificateOptions): Promise<ObtainCertificateResult> {
    const { signal } = opts;
    if (!this.signer.kid) {
      if (!opts.register) {
        throw AccountError.notRegistered();
      }
      await this.register(opts.register);
    }

    const order = await this.createOrder(opts.identifiers, {
      ...(opts.profile !== undefined && { profile: opts.profile }),
      ...(opts.replaces !== undefined && { replaces: opts.replaces }),
    });

    const solveOpts = {
      ...(opts.poll !== undefined && { poll: opts.poll }),
      ...(signal !== undefined && { signal }),
    };
    const challenge = opts.challenge;
    const ready =
      challenge.type === 'dns-01'
        ? await this.solveDns01(order, { ...challenge, ...solveOpts })
        : challenge.type === 'http-01'
          ? await this.solveHttp01(order, { ...challenge, ...solveOpts })
          : await this.solveTlsAlpn01(order, { ...challenge, ...solveOpts });

    signal?.throwIfAborted();
    const { derBase64Url, keys } = await createAcmeCsr(
      opts.identifiers,
      opts.key ?? DEFAULT_CERT_KEY,
    );
    const finalized = await this.finalize(ready, derBase64Url);
    const valid = await this.waitOrder(finalized, ['valid'], {
      ...opts.poll,
      ...(signal !== undefined && { signal }),
    });
    const certificate = await this.downloadCertificate(
      valid,
      opts.preferredChain !== undefined ? { preferredChain: opts.preferredChain } : {},
    );
    if (!keys.privateKey) {
      throw AccountError.missingPrivateKey();
    }
    return { certificate, privateKey: await exportPrivateKeyPem(keys.privateKey), order: valid };
  }

  public async finalize(order: AcmeOrder, csrDerBase64Url: Base64UrlString): Promise<AcmeOrder> {
    return this.orders.finalize(order, csrDerBase64Url);
  }

  public async waitOrder(
    order: AcmeOrder,
    targetStatuses: AcmeOrderStatus[],
    options?: WaitOrderOptions,
  ): Promise<AcmeOrder> {
    return this.orders.waitOrder(order, targetStatuses, options);
  }

  /**
   * Download the certificate chain; `preferredChain` picks an alternate chain by
   * the common name of its root issuer.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4.2
   */
  public async downloadCertificate(
    order: AcmeOrder,
    options: DownloadCertificateOptions = {},
  ): Promise<PemString> {
    return this.orders.downloadCertificate(order, options);
  }

  /**
   * Every chain the CA offers for the certificate, the default first.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.4.2
   */
  public async listChains(order: AcmeOrder): Promise<PemString[]> {
    return this.orders.listChains(order);
  }

  /**
   * Revoke a certificate
   *
   * @param certificatePem - PEM-encoded certificate (full chain or leaf only)
   * @param reason - Optional RFC 5280 CRL reason code (0-5)
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.6
   */
  public async revokeCertificate(certificatePem: string, reason?: number): Promise<void> {
    const { revokeCert } = await this.getDirectory();
    if (!revokeCert) throw AccountError.notSupported('revokeCert');
    expectStatus(
      await this.signer.signedPost(revokeCert, revocationPayload(certificatePem, reason)),
    );
  }

  /**
   * Revoke a certificate with its own key pair instead of the account key, for
   * when the account key is lost. The request carries the certificate's public
   * key as `jwk` and is signed with its private key.
   *
   * @param certificateKeys - The key pair the certificate was issued for, such as
   *   the `keys` returned by `createAcmeCsr()`
   * @throws {AccountError} The key pair has no private key
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.6
   */
  public async revokeCertificateWithKey(
    certificatePem: string,
    certificateKeys: AccountKeys | AcmeCryptoKeyPair,
    reason?: number,
  ): Promise<void> {
    const { privateKey, publicKey } = certificateKeys;
    if (!privateKey) {
      throw AccountError.missingPrivateKey();
    }
    const { revokeCert } = await this.getDirectory();
    if (!revokeCert) throw AccountError.notSupported('revokeCert');
    const signer = new AcmeRequestSigner(
      this.client,
      { privateKey, publicKey },
      {
        ...(this.opts.nonce !== undefined && { nonce: this.opts.nonce }),
      },
    );
    expectStatus(
      await signer.signedPost(revokeCert, revocationPayload(certificatePem, reason), {
        forceJwk: true,
      }),
    );
  }

  // --- Challenge solving (delegated to AcmeChallengeSolver) ---

  public async getAuthorization(authzUrl: string): Promise<AcmeAuthorization> {
    return this.challenges.getAuthorization(authzUrl);
  }

  public async getChallenge(challengeUrl: string): Promise<AcmeChallenge> {
    return this.challenges.getChallenge(challengeUrl);
  }

  public async acceptChallenge(challengeUrl: string): Promise<AcmeChallenge> {
    return this.challenges.acceptChallenge(challengeUrl);
  }

  public async solveDns01(order: AcmeOrder, opts: SolveDns01Options): Promise<AcmeOrder> {
    return this.challenges.solveDns01(order, opts);
  }

  /** @see https://datatracker.ietf.org/doc/html/rfc8737#section-3 */
  public async solveTlsAlpn01(order: AcmeOrder, opts: SolveTlsAlpn01Options): Promise<AcmeOrder> {
    return this.challenges.solveTlsAlpn01(order, opts);
  }

  /** @see https://datatracker.ietf.org/doc/html/draft-ietf-acme-dns-persist-01#section-3 */
  public async solveDnsPersist01(
    order: AcmeOrder,
    opts: SolveDnsPersist01Options,
  ): Promise<AcmeOrder> {
    return this.challenges.solveDnsPersist01(order, opts);
  }

  /**
   * Answer any challenge type, for example one this library does not know yet.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5.1
   */
  public async solveChallenge(
    order: AcmeOrder,
    opts: SolveCustomChallengeOptions,
  ): Promise<AcmeOrder> {
    return this.challenges.solveChallenge(order, opts);
  }

  public async solveHttp01(order: AcmeOrder, opts: SolveHttp01Options): Promise<AcmeOrder> {
    return this.challenges.solveHttp01(order, opts);
  }
}
