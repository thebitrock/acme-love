/**
 * ACME client-side errors for library operations
 *
 * These error classes provide typed representation of various error states
 * that can occur during ACME client operations. Each error class contains contextual
 * information to facilitate debugging and error handling.
 *
 * Note: These are distinct from AcmeError which represents RFC 8555 server errors.
 */

/**
 * Base class for all ACME operation errors
 *
 * Distinguished from AcmeError which represents server-side RFC 8555 errors.
 */
export abstract class AcmeOperationError extends Error {
  public abstract readonly code: string;
  public abstract readonly type: string;

  constructor(
    message: string,
    public readonly context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = this.constructor.name;

    // Support proper stack traces
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

/**
 * Errors related to domain authorization
 */
export class AuthorizationError extends AcmeOperationError {
  public readonly code = 'AUTHORIZATION_ERROR';
  public readonly type = 'authorization';

  public static invalid(domain: string, reason?: string): AuthorizationError {
    return new AuthorizationError(
      `Authorization for ${domain} is invalid and cannot be processed${reason ? `: ${reason}` : ''}`,
      { domain, status: 'invalid', reason },
    );
  }

  public static deactivated(domain: string): AuthorizationError {
    return new AuthorizationError(`Authorization for ${domain} has been deactivated`, {
      domain,
      status: 'deactivated',
    });
  }

  public static expired(domain: string): AuthorizationError {
    return new AuthorizationError(`Authorization for ${domain} has expired`, {
      domain,
      status: 'expired',
    });
  }

  public static revoked(domain: string): AuthorizationError {
    return new AuthorizationError(`Authorization for ${domain} has been revoked`, {
      domain,
      status: 'revoked',
    });
  }
}

/**
 * Errors related to challenges
 */
export class ChallengeError extends AcmeOperationError {
  public readonly code = 'CHALLENGE_ERROR';
  public readonly type = 'challenge';

  public static notFound(challengeType: string, domain: string): ChallengeError {
    return new ChallengeError(`Challenge type ${challengeType} not found for ${domain}`, {
      challengeType,
      domain,
    });
  }

  public static invalid(challengeType: string, domain: string, reason?: string): ChallengeError {
    return new ChallengeError(
      `Challenge ${challengeType} for ${domain} is invalid${reason ? `: ${reason}` : ''}`,
      { challengeType, domain, status: 'invalid', reason },
    );
  }

  public static invalidWithoutDetail(challengeType: string): ChallengeError {
    return new ChallengeError(`Challenge ${challengeType} is invalid without error detail`, {
      challengeType,
      status: 'invalid',
    });
  }

  public static malformed(challengeType: string, detail: string): ChallengeError {
    return new ChallengeError(`Malformed ${challengeType} challenge: ${detail}`, {
      challengeType,
      status: 'malformed',
    });
  }

  /**
   * A client-side step before the challenge is answered failed: publishing the
   * record or file (for example a hook), or the local check that it is visible.
   */
  public static preparationFailed(challengeType: string, detail: string): ChallengeError {
    return new ChallengeError(`${challengeType} challenge preparation failed: ${detail}`, {
      challengeType,
      status: 'preparation_failed',
    });
  }

  public static invalidToken(token: string): ChallengeError {
    return new ChallengeError(
      `Challenge token contains invalid characters (expected base64url): "${token.slice(0, 40)}"`,
      { status: 'invalid_token' },
    );
  }
}

/**
 * Errors related to certificate orders
 */
export class OrderError extends AcmeOperationError {
  public readonly code = 'ORDER_ERROR';
  public readonly type = 'order';

  /** A CSR or order needs at least one identifier. */
  public static noIdentifiers(): OrderError {
    return new OrderError('dnsNames must contain at least one DNS name or IP address');
  }

  public static noFinalizeUrl(): OrderError {
    return new OrderError('Order does not have finalize URL', { missing: 'finalize' });
  }

  public static invalid(orderUrl?: string): OrderError {
    return new OrderError(
      `Order${orderUrl ? ` ${orderUrl}` : ''} is invalid and the server gave no error detail`,
      { status: 'invalid', ...(orderUrl ? { orderUrl } : {}) },
    );
  }

  public static invalidOrderUrl(orderUrl: string): OrderError {
    return new OrderError(`Invalid order URL in Location header: "${orderUrl}"`, { orderUrl });
  }

  public static noOrderUrl(): OrderError {
    return new OrderError('Order does not have order URL', { missing: 'url' });
  }

  public static noCertificateUrl(): OrderError {
    return new OrderError('Order does not have certificate URL', { missing: 'certificate' });
  }

  /** The requested profile is not in the directory's `meta.profiles`. */
  public static unknownProfile(profile: string, available: string[]): OrderError {
    return new OrderError(
      available.length > 0
        ? `Unknown certificate profile "${profile}"; the CA offers: ${available.join(', ')}`
        : `Unknown certificate profile "${profile}"; the CA advertises no profiles`,
      { profile, available },
    );
  }

  /** An order identifier is neither an IP address nor a valid DNS name. */
  public static invalidIdentifier(value: string): OrderError {
    return new OrderError(`Invalid identifier "${value}": not a DNS name or IP address`, {
      value,
    });
  }

  public static invalidCertificate(certificateUrl: string): OrderError {
    return new OrderError('Certificate download did not return a PEM certificate chain', {
      certificateUrl,
    });
  }

  public static timeout(
    targetStatuses: string[],
    currentStatus: string,
    attempts: number,
  ): OrderError {
    return new OrderError(
      `Order did not reach target status ${targetStatuses.join(', ')} after ${attempts} attempts. Current status: ${currentStatus}`,
      { targetStatuses, currentStatus, attempts },
    );
  }
}

/**
 * Errors related to nonce management
 */
export class NonceError extends AcmeOperationError {
  public readonly code = 'NONCE_ERROR';
  public readonly type = 'nonce';

  /** No nonce arrived for a waiting request in time. */
  public static timeout(namespace: string, timeoutMs: number): NonceError {
    return new NonceError(
      `Nonce request timeout after ${timeoutMs}ms for namespace: ${namespace}`,
      { namespace, timeoutMs },
    );
  }

  /** A nonce request was still waiting when its pool was cleared. */
  public static cleared(namespace: string): NonceError {
    return new NonceError(`Nonce pool for namespace ${namespace} was cleared`, { namespace });
  }
}

/**
 * Errors related to the ACME directory
 */
export class DirectoryError extends AcmeOperationError {
  public readonly code = 'DIRECTORY_ERROR';
  public readonly type = 'directory';

  /** The directory response is not a JSON object with the required URLs (RFC 8555 §7.1.1). */
  public static invalid(directoryUrl: string, missing: string[]): DirectoryError {
    return new DirectoryError(
      `Invalid ACME directory at ${directoryUrl}: missing ${missing.join(', ')}`,
      { directoryUrl, missing },
    );
  }
}

/**
 * Errors related to ACME Renewal Information (RFC 9773)
 */
export class RenewalInfoError extends AcmeOperationError {
  public readonly code = 'RENEWAL_INFO_ERROR';
  public readonly type = 'renewal-info';

  /** The directory has no `renewalInfo` URL: the CA does not support ARI. */
  public static notSupported(directoryUrl: string): RenewalInfoError {
    return new RenewalInfoError(`The ACME server at ${directoryUrl} does not support ARI`, {
      directoryUrl,
    });
  }

  /** The certificate has no Authority Key Identifier, so it has no ARI identifier. */
  public static noAuthorityKeyIdentifier(): RenewalInfoError {
    return new RenewalInfoError('Certificate has no Authority Key Identifier extension');
  }

  /** The renewalInfo response has no valid suggestedWindow (RFC 9773 §4.2). */
  public static invalid(url: string): RenewalInfoError {
    return new RenewalInfoError(`Invalid renewal info from ${url}`, { url });
  }
}

/**
 * Errors related to account operations
 */
export class AccountError extends AcmeOperationError {
  public readonly code = 'ACCOUNT_ERROR';
  public readonly type = 'account';

  public static notRegistered(): AccountError {
    return new AccountError('Account not registered. Call register() first.', {
      action: 'register_required',
    });
  }

  /** A certificate key pair has no private key. */
  public static missingPrivateKey(): AccountError {
    return new AccountError('Certificate key pair has no private key');
  }

  public static noAccountUrl(): AccountError {
    return new AccountError('No account URL in registration response', {
      missing: 'location_header',
    });
  }

  /** The directory has no URL for this operation (RFC 8555 §7.1.1). */
  public static notSupported(operation: 'keyChange' | 'revokeCert'): AccountError {
    return new AccountError(`The ACME server's directory has no ${operation} URL`, {
      missing: operation,
    });
  }

  public static invalidAccountUrl(accountUrl: string): AccountError {
    return new AccountError(`Invalid account URL in Location header: "${accountUrl}"`, {
      accountUrl,
    });
  }

  /** The account key is not an EC P-256/384/521 or RSA key. */
  public static unsupportedKey(detail: string): AccountError {
    return new AccountError(`Unsupported ${detail}`, { action: 'unsupported_key' });
  }

  /** The EAB HMAC key is not base64url (RFC 8555 §7.3.4). */
  public static invalidEabKey(): AccountError {
    return new AccountError('EAB HMAC key must be a valid base64url-encoded string', {
      action: 'invalid_eab_key',
    });
  }
}

/**
 * Errors of the HTTP transport before or while a response is read
 */
export class TransportError extends AcmeOperationError {
  public readonly code = 'TRANSPORT_ERROR';
  public readonly type = 'transport';

  /** ACME requests are HTTPS only (RFC 8555 §6.1). */
  public static insecureUrl(url: string, protocol: string): TransportError {
    return new TransportError(`ACME protocol requires HTTPS, got "${protocol}" for ${url}`, {
      url,
    });
  }

  public static invalidUrl(url: string, cause: unknown): TransportError {
    const error = new TransportError(`Invalid URL: ${url}`, { url });
    Object.defineProperty(error, 'cause', { value: cause, enumerable: false });
    return error;
  }

  /**
   * The request failed below HTTP: connection refused or reset, DNS failure,
   * TLS error or a timeout. The original error is `cause`; its code
   * (`ECONNREFUSED`, `UND_ERR_HEADERS_TIMEOUT`, ...) is `context.code`.
   */
  public static network(method: string, url: string, cause: unknown): TransportError {
    const detail = cause instanceof Error ? cause.message : String(cause);
    const code = networkCode(cause);
    const error = new TransportError(`${method} ${url} failed: ${detail}`, {
      url,
      method,
      ...(code !== undefined && { code }),
    });
    Object.defineProperty(error, 'cause', { value: cause, enumerable: false });
    return error;
  }

  /** The response body is larger than the client accepts. */
  public static bodyTooLarge(maxBytes: number): TransportError {
    return new TransportError(`Response body exceeds maximum allowed size of ${maxBytes} bytes`, {
      maxBytes,
    });
  }
}

/** System or undici error code of `error` or of its `cause` (undici wraps socket errors). */
function networkCode(error: unknown): string | undefined {
  for (let e = error, depth = 0; e && typeof e === 'object' && depth < 3; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Union type for all ACME operation errors
 */
export type AcmeOperationErrorType =
  | AuthorizationError
  | ChallengeError
  | OrderError
  | AccountError
  | NonceError
  | DirectoryError
  | RenewalInfoError
  | TransportError;

/**
 * Type guards for error type checking
 */
export function isAuthorizationError(error: unknown): error is AuthorizationError {
  return error instanceof AuthorizationError;
}

export function isChallengeError(error: unknown): error is ChallengeError {
  return error instanceof ChallengeError;
}

export function isOrderError(error: unknown): error is OrderError {
  return error instanceof OrderError;
}

export function isDirectoryError(error: unknown): error is DirectoryError {
  return error instanceof DirectoryError;
}

export function isAccountError(error: unknown): error is AccountError {
  return error instanceof AccountError;
}

export function isNonceError(error: unknown): error is NonceError {
  return error instanceof NonceError;
}

export function isRenewalInfoError(error: unknown): error is RenewalInfoError {
  return error instanceof RenewalInfoError;
}

export function isTransportError(error: unknown): error is TransportError {
  return error instanceof TransportError;
}

export function isAcmeOperationError(error: unknown): error is AcmeOperationErrorType {
  return error instanceof AcmeOperationError;
}
