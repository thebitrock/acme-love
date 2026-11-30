/**
 * ACME Renewal Information (ARI) as returned by `AcmeClient.getRenewalInfo()`.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc9773#section-4.2
 */
export interface AcmeRenewalInfo {
  /** The window in which the CA suggests renewing the certificate */
  suggestedWindow: { start: Date; end: Date };
  /** Page explaining the window (for example, a mass revocation); show it to the operator */
  explanationURL?: string;
  /**
   * When to fetch renewal info again: the server's `Retry-After`, limited to
   * 1 minute .. 1 day, or 6 hours when the server sends none (RFC 9773 §4.3).
   */
  retryAfter: Date;
}
