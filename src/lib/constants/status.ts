/**
 * RFC 5280 CRL Reason Codes for certificate revocation
 *
 * @see https://datatracker.ietf.org/doc/html/rfc5280#section-5.3.1
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.6
 */
export const REVOCATION_REASON = {
  UNSPECIFIED: 0,
  KEY_COMPROMISE: 1,
  CA_COMPROMISE: 2,
  AFFILIATION_CHANGED: 3,
  SUPERSEDED: 4,
  CESSATION_OF_OPERATION: 5,
} as const;

export type RevocationReasonValue = (typeof REVOCATION_REASON)[keyof typeof REVOCATION_REASON];
