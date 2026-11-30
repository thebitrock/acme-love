import {
  AccountDoesNotExistError,
  AlreadyRevokedError,
  BadCSRError,
  BadNonceError,
  BadPublicKeyError,
  BadRevocationReasonError,
  AlreadyReplacedError,
  InvalidProfileError,
  BadSignatureAlgorithmError,
  CAAError,
  CompoundError,
  ConnectionError,
  DNSError,
  ExternalAccountRequiredError,
  IncorrectResponseError,
  InvalidContactError,
  MalformedError,
  OrderNotReadyError,
  RateLimitedError,
  RejectedIdentifierError,
  ServerInternalError,
  ServerMaintenanceError,
  TLSError,
  UnauthorizedError,
  UnsupportedContactError,
  UnsupportedIdentifierError,
  UserActionRequiredError,
  AcmeError,
} from './acme-server-errors.js';
import { ACME_ERROR, type AcmeErrorType } from './codes.js';
import { retryAfterMsFromHeaders } from '../utils/retry-after.js';

// We intentionally accept rest args for specific specialized error ctors
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ctor = new (detail?: string, status?: number, ...rest: any[]) => AcmeError;

const FACTORY: Partial<Record<AcmeErrorType, Ctor>> = {
  [ACME_ERROR.accountDoesNotExist]: AccountDoesNotExistError,
  [ACME_ERROR.alreadyRevoked]: AlreadyRevokedError,
  [ACME_ERROR.badCSR]: BadCSRError,
  [ACME_ERROR.badNonce]: BadNonceError,
  [ACME_ERROR.badPublicKey]: BadPublicKeyError,
  [ACME_ERROR.badRevocationReason]: BadRevocationReasonError,
  [ACME_ERROR.alreadyReplaced]: AlreadyReplacedError,
  [ACME_ERROR.invalidProfile]: InvalidProfileError,
  [ACME_ERROR.badSignatureAlgorithm]: BadSignatureAlgorithmError,
  [ACME_ERROR.caa]: CAAError,
  [ACME_ERROR.compound]: CompoundError,
  [ACME_ERROR.connection]: ConnectionError,
  [ACME_ERROR.dns]: DNSError,
  [ACME_ERROR.externalAccountRequired]: ExternalAccountRequiredError,
  [ACME_ERROR.incorrectResponse]: IncorrectResponseError,
  [ACME_ERROR.invalidContact]: InvalidContactError,
  [ACME_ERROR.malformed]: MalformedError,
  [ACME_ERROR.orderNotReady]: OrderNotReadyError,
  [ACME_ERROR.rateLimited]: RateLimitedError,
  [ACME_ERROR.rejectedIdentifier]: RejectedIdentifierError,
  [ACME_ERROR.serverInternal]: ServerInternalError,
  [ACME_ERROR.tls]: TLSError,
  [ACME_ERROR.unauthorized]: UnauthorizedError,
  [ACME_ERROR.unsupportedContact]: UnsupportedContactError,
  [ACME_ERROR.unsupportedIdentifier]: UnsupportedIdentifierError,
  [ACME_ERROR.userActionRequired]: UserActionRequiredError,
} as const;

/** Characters of a non-problem body kept in the error message */
const BODY_EXCERPT_LENGTH = 200;

function nonProblemError(body: unknown, httpStatus: number | undefined): AcmeError {
  const text =
    typeof body === 'string'
      ? body
      : body instanceof Uint8Array
        ? Buffer.from(body).toString()
        : '';
  const excerpt = text.replace(/\s+/g, ' ').trim().slice(0, BODY_EXCERPT_LENGTH);
  const prefix =
    httpStatus === undefined ? 'Unknown error shape' : `Unexpected response HTTP ${httpStatus}`;
  return new AcmeError(excerpt ? `${prefix}: ${excerpt}` : prefix, httpStatus);
}

/**
 * Map an RFC 7807 problem document to a typed error.
 *
 * A body that is not a problem document (an HTML error page from a proxy,
 * plain text, bytes) gives an `AcmeError` with the HTTP status and a short
 * excerpt of the body.
 *
 * @param problem - Response body (problem document)
 * @param headers - Response headers; a `Retry-After` header sets
 *   `RateLimitedError.retryAfter` (RFC 8555 §6.6). A `retryAfter` body field is
 *   used only when the header is absent.
 * @param httpStatus - Response status code, used when the body has no `status`
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-6.7
 */
export function createErrorFromProblem(
  problem: unknown,
  headers?: Readonly<Record<string, unknown>>,
  httpStatus?: number,
): AcmeError {
  // RFC7807/ACME
  if (!problem || typeof problem !== 'object' || problem instanceof Uint8Array) {
    return nonProblemError(problem, httpStatus);
  }

  // RFC 7807 fields come from the server: use them only when they have the expected type.
  const p = problem as Record<string, unknown>;
  const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

  const type: string = str(p.type) ?? ACME_ERROR.serverInternal;
  let effectiveType = type;
  const detail: string = str(p.detail) ?? str(p.title) ?? 'Unknown error';
  // Fallback mapping (A): some CAs return detail 'Errors during validation' with missing/incorrect type
  if (
    (!p.type || p.type === ACME_ERROR.serverInternal) &&
    detail === 'Errors during validation' &&
    Array.isArray(p.subproblems) &&
    p.subproblems.length > 0
  ) {
    effectiveType = ACME_ERROR.compound;
  }
  const status: number | undefined = typeof p.status === 'number' ? p.status : httpStatus;
  const instance: string | undefined = str(p.instance);
  const algorithms = Array.isArray(p.algorithms)
    ? p.algorithms.filter((a): a is string => typeof a === 'string')
    : undefined;

  const ctor = FACTORY[effectiveType as AcmeErrorType] ?? AcmeError;
  let err: AcmeError;

  // Special handling for maintenance errors
  if (
    type === ACME_ERROR.serverInternal &&
    (detail.includes('maintenance') || detail.includes('service is down') || status === 503)
  ) {
    err = new ServerMaintenanceError(detail, status);
  } else if (ctor === BadSignatureAlgorithmError) {
    err = new BadSignatureAlgorithmError(detail, status, algorithms);
  } else if (ctor === RateLimitedError) {
    const headerMs = retryAfterMsFromHeaders(headers);
    const bodyDate =
      typeof p.retryAfter === 'string' || typeof p.retryAfter === 'number'
        ? new Date(p.retryAfter)
        : undefined;
    const retryAfter =
      headerMs !== null
        ? new Date(Date.now() + headerMs)
        : bodyDate && !Number.isNaN(bodyDate.getTime())
          ? bodyDate
          : undefined;

    err = new RateLimitedError(detail, status ?? 429, retryAfter);
  } else if (ctor === UserActionRequiredError) {
    err = new UserActionRequiredError(detail, status ?? 403, instance);
  } else {
    err = new ctor(detail, status);

    if (err instanceof AcmeError && ctor === AcmeError) {
      err.type = effectiveType;
      err.instance = instance;
    }
  }

  if (Array.isArray(p.subproblems)) {
    for (const sub of p.subproblems) {
      err.addSubproblem(createErrorFromProblem(sub));
    }
  }

  // Reinforce proper error name (in case of prototype issues across realms)
  try {
    err.name = err.constructor.name;
  } catch {
    /* ignore */
  }

  return err;
}
