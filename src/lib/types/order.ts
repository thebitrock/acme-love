import type { ChallengeToken } from './branded.js';

/**
 * RFC 8555 ACME Order and Challenge Types
 *
 * Type definitions for ACME orders, authorizations, and challenges
 * according to RFC 8555 specifications.
 */

// Import modern types
import type {
  AcmeOrderStatus,
  AcmeAuthorizationStatus,
  AcmeChallengeStatus,
  AcmeChallengeType,
} from './status.js';

// Re-export for convenience
export type {
  AcmeOrderStatus,
  AcmeAuthorizationStatus,
  AcmeChallengeStatus,
  AcmeChallengeType,
} from './status.js';

/**
 * ACME Identifier
 */
export interface AcmeIdentifier {
  /** Type of identifier (usually 'dns') */
  type: string;
  /** The identifier value (domain name) */
  value: string;
}

/**
 * RFC 7807 Problem Document for ACME error responses
 *
 * @see https://datatracker.ietf.org/doc/html/rfc7807
 */
export interface AcmeProblem {
  /** Problem type URI (e.g., "urn:ietf:params:acme:error:rateLimited") */
  type?: string;
  /** Human-readable error description */
  detail?: string;
  /** HTTP status code */
  status?: number;
  /** Sub-problems for compound errors */
  subproblems?: AcmeProblem[];
}

/**
 * ACME Challenge according to RFC 8555
 */
export interface AcmeChallenge {
  /** Challenge type */
  type: AcmeChallengeType;
  /** Challenge URL */
  url: string;
  /** Challenge status */
  status: AcmeChallengeStatus;
  /** Challenge token (base64url, RFC 8555 §8.1). Absent for `dns-persist-01`. */
  token?: ChallengeToken;
  /** `dns-persist-01` (draft-ietf-acme-dns-persist-01): the account URL to put in the record */
  accounturi?: string;
  /** `dns-persist-01` (draft-ietf-acme-dns-persist-01): issuer names the CA accepts */
  'issuer-domain-names'?: string[];
  /** `dns-persist-01` (draft-ietf-acme-dns-persist-02 and later): issuer names the CA accepts */
  issuerDomainNames?: string[];
  /** Validation timestamp */
  validated?: string;
  /** Error information if validation failed */
  error?: AcmeProblem;
}

/**
 * ACME Authorization according to RFC 8555
 */
export interface AcmeAuthorization {
  /** Authorization identifier */
  identifier: AcmeIdentifier;
  /** Authorization status */
  status: AcmeAuthorizationStatus;
  /** Expiration timestamp */
  expires?: string;
  /** Available challenges */
  challenges: AcmeChallenge[];
  /** Wildcard authorization flag */
  wildcard?: boolean;
}

/**
 * ACME Order according to RFC 8555
 */
export interface AcmeOrder {
  /** Order status */
  status: AcmeOrderStatus;
  /** Order expiration */
  expires?: string;
  /** Identifiers for this order */
  identifiers: AcmeIdentifier[];
  /** Authorization URLs */
  authorizations: string[];
  /** Finalize URL for CSR submission */
  finalize: string;
  /** Certificate URL (available when status is 'valid') */
  certificate?: string;
  /** Order URL (set by client) */
  url?: string;
  /** ARI identifier of the certificate this order replaces (RFC 9773 §5) */
  replaces?: string;
  /** Certificate profile of the order (draft-ietf-acme-profiles-03 §4) */
  profile?: string;
  /** Error information if order failed */
  error?: AcmeProblem;
}
