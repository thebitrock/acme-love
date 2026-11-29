/**
 * ACME account object as returned by newAccount and account POST-as-GET.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.1.2
 */
export interface AcmeAccountObject {
  status: 'valid' | 'deactivated' | 'revoked';
  /** `mailto:` URLs */
  contact?: string[];
  termsOfServiceAgreed?: boolean;
  /** The JWS sent at registration, echoed by some servers */
  externalAccountBinding?: unknown;
  /** URL of the account's orders list (RFC 8555 §7.1.2.1) */
  orders?: string;
}
