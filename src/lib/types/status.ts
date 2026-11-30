/**
 * ACME Status Types and Constants
 *
 * Modern TypeScript approach combining type safety with runtime constants.
 * This approach provides both compile-time type checking and runtime validation
 * while maintaining excellent IntelliSense support and preventing typos.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.6
 */

/**
 * ACME Order Status
 *
 * Order status transitions according to RFC 8555:
 * pending -> ready -> processing -> valid
 *            |-> invalid (on error or expiration)
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.3
 */
export const ORDER_STATUS = {
  PENDING: 'pending',
  READY: 'ready',
  PROCESSING: 'processing',
  VALID: 'valid',
  INVALID: 'invalid',
} as const;

export type AcmeOrderStatus = (typeof ORDER_STATUS)[keyof typeof ORDER_STATUS];

/**
 * ACME Authorization Status
 *
 * Authorization status transitions according to RFC 8555:
 * pending -> (valid|invalid) -> (expired|deactivated|revoked)
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.4
 */
export const AUTHORIZATION_STATUS = {
  PENDING: 'pending',
  VALID: 'valid',
  INVALID: 'invalid',
  DEACTIVATED: 'deactivated',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
} as const;

export type AcmeAuthorizationStatus =
  (typeof AUTHORIZATION_STATUS)[keyof typeof AUTHORIZATION_STATUS];

/**
 * ACME Challenge Status
 *
 * Challenge status transitions according to RFC 8555:
 * pending -> processing -> (valid|invalid)
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.5
 */
export const CHALLENGE_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  VALID: 'valid',
  INVALID: 'invalid',
} as const;

export type AcmeChallengeStatus = (typeof CHALLENGE_STATUS)[keyof typeof CHALLENGE_STATUS];

/**
 * ACME Challenge Types
 *
 * Standard challenge types defined in RFC 8555 and related specifications.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-8
 */
export const CHALLENGE_TYPE = {
  HTTP_01: 'http-01',
  DNS_01: 'dns-01',
  TLS_ALPN_01: 'tls-alpn-01',
  DNS_PERSIST_01: 'dns-persist-01',
} as const;

export type AcmeChallengeType = (typeof CHALLENGE_TYPE)[keyof typeof CHALLENGE_TYPE];
