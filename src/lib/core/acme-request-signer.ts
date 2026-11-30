/**
 * ACME Request Signer
 *
 * Handles JWS-authenticated requests to ACME servers with automatic nonce
 * management and algorithm detection per RFC 8555 Section 6.2.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.2
 * @see https://datatracker.ietf.org/doc/html/rfc7515
 */

import * as jose from 'jose';

import type { webcrypto } from 'crypto';
import type { AcmeClient } from './acme-client.js';
import type { AccountUrl } from '../types/branded.js';
import { NonceManager, type NonceOptions } from '../managers/nonce-manager.js';
import type { AcmeDirectory } from '../types/directory.js';
import type { AcmeResponse, FlattenedJws } from '../types/response.js';
import { withRetry } from '../transport/retry.js';
import { retryAfterMsFromHeaders } from '../utils/retry-after.js';
import { RATE_LIMIT_MAX_RETRIES, RATE_LIMIT_MAX_WAIT_MS } from '../constants/defaults.js';
import { AccountError } from '../errors/acme-operation-errors.js';

/**
 * Keys bound to a single ACME account session
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-11.1
 */
export interface AccountKeys {
  privateKey: webcrypto.CryptoKey;
  publicKey: webcrypto.CryptoKey;
}

/**
 * External Account Binding parameters for CA pre-authorization
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.4
 */
export interface ExternalAccountBinding {
  /** Key identifier provided by the CA */
  kid: string;
  /** HMAC key (base64url encoded) provided by the CA */
  hmacKey: string;
}

/**
 * Opt-in wait-and-retry for rate-limited requests (RFC 8555 §6.6)
 *
 * With `rateLimited: true`, a 429 or 503 response is retried after its
 * `Retry-After` (or exponential backoff when absent), re-signed with a fresh
 * nonce each time. When retries run out, or `Retry-After` exceeds `maxWaitMs`,
 * the last response is returned and the caller throws `RateLimitedError` as usual.
 */
export interface RateLimitRetryOptions {
  /** Retry 429 and 503 responses */
  rateLimited: boolean;
  /** Retries after the first attempt (default: 3) */
  maxRetries?: number;
  /** Longest single wait in ms; a longer Retry-After is not waited for (default: 60000) */
  maxWaitMs?: number;
}

const RATE_LIMIT_STATUSES = new Set([429, 503]);

/** The three members RFC 8555 sends; jose's type also allows `header` and an absent `protected`. */
function flattened(jws: jose.FlattenedJWS): FlattenedJws {
  return { protected: jws.protected ?? '', payload: jws.payload, signature: jws.signature };
}

/** Internal: a rate-limited response raised so that withRetry retries it */
class RetryableResponse extends Error {
  constructor(public readonly response: AcmeResponse) {
    super(`HTTP ${response.statusCode}`);
  }

  public get headers(): AcmeResponse['headers'] {
    return this.response.headers;
  }
}

/**
 * Detect JWS algorithm from a WebCrypto public key
 *
 * Inspects the JWK representation of the key to determine the appropriate
 * JWS algorithm. Supports EC (P-256, P-384, P-521) and RSA keys; for RSA the
 * algorithm follows the key's hash (SHA-256 → RS256, SHA-384 → RS384, SHA-512 → RS512).
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.2
 *
 * @param publicKey - WebCrypto public key to inspect
 * @returns JWS algorithm identifier (e.g., 'ES256', 'RS256')
 */
export async function detectJwsAlgorithm(publicKey: webcrypto.CryptoKey): Promise<string> {
  return jwsAlgorithmFromJwk(await jose.exportJWK(publicKey), publicKey);
}

function jwsAlgorithmFromJwk(jwk: jose.JWK, publicKey: webcrypto.CryptoKey): string {
  if (jwk.kty === 'EC') {
    switch (jwk.crv) {
      case 'P-256':
        return 'ES256';
      case 'P-384':
        return 'ES384';
      case 'P-521':
        return 'ES512';
      default:
        throw AccountError.unsupportedKey(`EC curve: ${jwk.crv}`);
    }
  }

  if (jwk.kty === 'RSA') {
    // A WebCrypto RSASSA key is bound to one hash, so the JWS alg must match it.
    // Most CAs (Let's Encrypt, Pebble) accept only RS256 and answer RS384/RS512
    // with badSignatureAlgorithm; use SHA-256 for RSA account keys.
    const hash = (publicKey.algorithm as webcrypto.RsaHashedKeyAlgorithm).hash?.name;
    if (hash === 'SHA-384') return 'RS384';
    if (hash === 'SHA-512') return 'RS512';
    return 'RS256';
  }

  throw AccountError.unsupportedKey(`key type: ${jwk.kty}`);
}

/**
 * ACME Request Signer
 *
 * Low-level signing layer that produces JWS-authenticated POST requests
 * with automatic nonce management, algorithm detection, and EAB support.
 */
/** Options of {@link AcmeRequestSigner.signedPost}. */
export interface SignedPostOptions {
  /** Sign with a `jwk` header instead of `kid` (newAccount, revocation with the certificate key) */
  forceJwk?: boolean;
  /** Aborts the request in flight and any rate-limit wait; rejects with `signal.reason` */
  signal?: AbortSignal;
}

export class AcmeRequestSigner {
  /** Account URL used as the JWS `kid`; undefined until the account is known */
  public kid: AccountUrl | undefined;

  private readonly client: AcmeClient;
  private nonce: NonceManager | null = null;
  private readonly nonceOptions: NonceOptions;
  private jwsAlgorithm: string | null = null;
  private readonly retry: RateLimitRetryOptions | undefined;
  private jwk: Promise<jose.JWK> | undefined;
  private thumbprint: Promise<string> | undefined;
  private accountKeys: AccountKeys;

  constructor(
    client: AcmeClient,
    keys: AccountKeys,
    opts: {
      kid?: AccountUrl;
      nonce?: NonceOptions;
      /** @internal Test injection; not part of the public API. */
      nonceManager?: NonceManager;
      retry?: RateLimitRetryOptions;
    },
  ) {
    this.client = client;
    this.accountKeys = keys;
    this.kid = opts.kid;
    this.nonceOptions = opts.nonce || {};
    this.retry = opts.retry;
    if (opts.nonceManager) {
      this.nonce = opts.nonceManager;
    }
  }

  /** Current account key pair; changes after {@link replaceKeys} */
  public get keys(): AccountKeys {
    return this.accountKeys;
  }

  /**
   * Switch to a new account key after a successful key change. The order manager
   * and challenge solver share this signer, so it is updated in place; the cached
   * JWK, thumbprint and JWS algorithm belong to the old key and are dropped.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.5
   */
  public replaceKeys(keys: AccountKeys): void {
    this.accountKeys = keys;
    this.jwk = undefined;
    this.thumbprint = undefined;
    this.jwsAlgorithm = null;
  }

  /**
   * Inner JWS of a key change: payload `{ account, oldKey }`, signed by the new
   * key with a `jwk` header and no nonce or kid. The caller sends it as the
   * payload of a normal kid-signed request to the same `url`.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.5
   */
  public async createKeyChangeJws(newKeys: AccountKeys, url: string): Promise<FlattenedJws> {
    const newJwk = await jose.exportJWK(newKeys.publicKey);
    const payload = { account: this.kid, oldKey: await this.publicJwk() };
    return flattened(
      await new jose.FlattenedSign(new TextEncoder().encode(JSON.stringify(payload)))
        .setProtectedHeader({
          alg: jwsAlgorithmFromJwk(newJwk, newKeys.publicKey),
          jwk: newJwk,
          url,
        })
        .sign(newKeys.privateKey),
    );
  }

  public async getDirectory(): Promise<AcmeDirectory> {
    return this.client.getDirectory();
  }

  /**
   * Create signed POST request to ACME server with automatic nonce retry
   *
   * @param url - Target ACME resource URL
   * @param payload - Request payload (object, string, Uint8Array, or null for POST-as-GET)
   * @param options - `forceJwk` (newAccount) and `signal`
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.2
   */
  public async signedPost(
    url: string,
    payload: string | Record<string, unknown> | Uint8Array | null | undefined,
    options: SignedPostOptions = {},
  ): Promise<AcmeResponse> {
    const { forceJwk = false, signal } = options;
    const nonceManager = await this.ensureNonceManager();
    const namespace = new URL(this.client.directoryUrl).host;
    const alg = await this.getAlgorithm();

    const send = (): Promise<AcmeResponse> =>
      nonceManager.withNonceRetry(namespace, async (nonce) => {
        const protectedHeader: Record<string, unknown> = {
          alg,
          nonce,
          url,
        };

        if (forceJwk || !this.kid) {
          protectedHeader.jwk = await this.publicJwk();
        } else {
          protectedHeader.kid = this.kid;
        }

        const encodedPayload =
          payload === null || payload === undefined
            ? new Uint8Array(0)
            : new TextEncoder().encode(
                typeof payload === 'string' ? payload : JSON.stringify(payload),
              );

        const jws = await new jose.FlattenedSign(encodedPayload)
          .setProtectedHeader(protectedHeader)
          .sign(this.keys.privateKey);

        return this.client
          .getHttp()
          .post(url, jws, { 'Content-Type': 'application/jose+json' }, signal);
      });

    if (!this.retry?.rateLimited) {
      return send();
    }

    const maxWaitMs = this.retry.maxWaitMs ?? RATE_LIMIT_MAX_WAIT_MS;
    try {
      return await withRetry(
        async () => {
          const response = await send();
          if (!RATE_LIMIT_STATUSES.has(response.statusCode)) {
            return response;
          }
          const waitMs = retryAfterMsFromHeaders(response.headers);
          if (waitMs !== null && waitMs > maxWaitMs) {
            return response;
          }
          throw new RetryableResponse(response);
        },
        {
          maxRetries: this.retry.maxRetries ?? RATE_LIMIT_MAX_RETRIES,
          maxDelayMs: maxWaitMs,
          shouldRetry: (error) => error instanceof RetryableResponse,
          ...(signal !== undefined && { signal }),
        },
        `POST ${url}`,
      );
    } catch (error) {
      if (error instanceof RetryableResponse) {
        return error.response;
      }
      throw error;
    }
  }

  /**
   * Compute Key Authorization per RFC 8555 Section 8.1
   *
   * Format: token || '.' || base64url(JWK_Thumbprint(accountKey))
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-8.1
   * @see https://datatracker.ietf.org/doc/html/rfc7638
   */
  public async keyAuthorization(token: string): Promise<string> {
    this.thumbprint ??= this.publicJwk().then((jwk) => jose.calculateJwkThumbprint(jwk, 'sha256'));
    return `${token}.${await this.thumbprint}`;
  }

  /**
   * Create the External Account Binding for a `newAccount` request.
   *
   * A flattened JWS (RFC 8555 §6.2) whose payload is the account public JWK,
   * MAC'd with the CA-issued HMAC key: protected header `{ alg: 'HS256', kid, url }`.
   *
   * @param eab - EAB credentials (kid and base64url HMAC key)
   * @param url - The `newAccount` URL (must match the outer JWS `url`)
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.3.4
   */
  public async createExternalAccountBindingJws(
    eab: ExternalAccountBinding,
    url: string,
  ): Promise<FlattenedJws> {
    // Validate EAB HMAC key is valid base64url
    if (!/^[A-Za-z0-9_-]+$/.test(eab.hmacKey)) {
      throw AccountError.invalidEabKey();
    }

    const publicKeyJwk = await this.publicJwk();
    const hmacKey = jose.base64url.decode(eab.hmacKey);

    return flattened(
      await new jose.FlattenedSign(new TextEncoder().encode(JSON.stringify(publicKeyJwk)))
        .setProtectedHeader({ alg: 'HS256', kid: eab.kid, url })
        .sign(hmacKey),
    );
  }

  private async ensureNonceManager(): Promise<NonceManager> {
    if (!this.nonce) {
      const directory = await this.client.getDirectory();
      this.nonce = new NonceManager({
        newNonceUrl: directory.newNonce,
        fetch: (url: string) => this.client.getHttp().head(url),
        ...this.client.getDefaultNonceOptions(),
        ...this.nonceOptions,
      });
    }
    return this.nonce;
  }

  private async getAlgorithm(): Promise<string> {
    if (!this.jwsAlgorithm) {
      this.jwsAlgorithm = jwsAlgorithmFromJwk(await this.publicJwk(), this.keys.publicKey);
    }
    return this.jwsAlgorithm;
  }

  /** Account public key as a JWK, exported once per signer (the keys are readonly) */
  private publicJwk(): Promise<jose.JWK> {
    this.jwk ??= jose.exportJWK(this.keys.publicKey);
    return this.jwk;
  }
}
