/**
 * RFC 8555 ACME HTTP-01 Challenge Validator
 *
 * HTTP-01 challenge validation for ACME protocol according to RFC 8555 Section 8.3.
 * Features:
 * - Standard HTTP challenge file validation
 * - Redirect following with limits
 * - Configurable timeouts and options
 * - Comprehensive error reporting
 * - Key authorization validation
 */

import { request } from 'undici';
import { isIP } from 'net';
import { buildUserAgent } from '../utils/user-agent.js';

/** RFC 1123 hostname pattern (labels separated by dots, no trailing dot). */
const HOSTNAME_RE = /^(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.[A-Za-z0-9-]{1,63})*$/;

/**
 * Checks the URL form only. Since 4.0 private and loopback addresses are allowed
 * (private CAs, internal hosts); callers that pass untrusted URLs restrict them.
 */
function validateDomain(domain: string): void {
  if (isIP(domain) === 0 && !HOSTNAME_RE.test(domain)) {
    throw new Error(`Invalid domain name: "${domain}"`);
  }
}

function validateChallengeUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid protocol in challenge URL: ${parsed.protocol}`);
  }
  // URL keeps the brackets of an IPv6 literal ("[2001:db8::1]"); isIP() does not accept them
  validateDomain(parsed.hostname.replace(/^\[(.*)\]$/, '$1'));
}

/** Redirect hops followed, as the CA does (RFC 8555 §8.3); Let's Encrypt allows up to 10. */
const MAX_REDIRECTS = 3;

/**
 * Result of HTTP-01 challenge validation
 */
export interface AcmeHttpValidationResult {
  /** Validation success status */
  ok: boolean;
  /** Actual response content from challenge URL */
  content?: string;
  /** HTTP response status code */
  statusCode?: number;
  /** Validation failure reasons */
  reasons?: string[];
}

/**
 * Options for HTTP-01 challenge validation
 */
export interface AcmeHttpValidationOptions {
  /** Request timeout in milliseconds, for the whole check including redirects (default: 4000) */
  timeoutMs?: number;
  /** Follow HTTP redirects with max 3 hops (default: true) */
  followRedirects?: boolean;
  /** Custom User-Agent header for requests */
  userAgent?: string;
}

/**
 * Validate HTTP-01 challenge by fetching the challenge file
 *
 * RFC 8555 Section 8.3: The ACME server validates the challenge by performing
 * an HTTP GET request to the challenge URL.
 *
 * @param domain The domain being validated
 * @param token The challenge token from ACME server
 * @param expectedKeyAuth The expected key authorization value
 * @param opts Validation options
 * @returns `{ ok: false, reasons }` for an invalid domain, like any other failure; never throws
 */
export async function validateHttp01Challenge(
  domain: string,
  token: string,
  expectedKeyAuth?: string,
  opts: AcmeHttpValidationOptions = {},
): Promise<AcmeHttpValidationResult> {
  try {
    validateDomain(domain);
  } catch (error) {
    return { ok: false, reasons: [error instanceof Error ? error.message : String(error)] };
  }
  // RFC 3986 §3.2.2: an IPv6 literal goes in brackets
  const host = isIP(domain) === 6 ? `[${domain}]` : domain;
  const url = `http://${host}/.well-known/acme-challenge/${token}`;
  return validateHttp01ChallengeByUrl(url, expectedKeyAuth, opts);
}

/**
 * Convenience function to validate HTTP-01 challenge with URL
 * @param challengeUrl Full URL to the challenge file
 * @param expectedKeyAuth Expected key authorization value
 * @param opts Validation options
 */
export async function validateHttp01ChallengeByUrl(
  challengeUrl: string,
  expectedKeyAuth?: string,
  opts: AcmeHttpValidationOptions = {},
): Promise<AcmeHttpValidationResult> {
  const { timeoutMs = 4000, followRedirects = true, userAgent = buildUserAgent() } = opts;

  try {
    validateChallengeUrl(challengeUrl);
    const signal = AbortSignal.timeout(timeoutMs);
    let url = challengeUrl;
    let response: Awaited<ReturnType<typeof request>>;
    for (let hop = 0; ; hop++) {
      response = await request(url, {
        method: 'GET',
        headers: { 'User-Agent': userAgent, Accept: 'text/plain' },
        bodyTimeout: timeoutMs,
        headersTimeout: timeoutMs,
        signal,
      });
      const location = response.headers.location;
      const isRedirect = response.statusCode >= 300 && response.statusCode < 400 && location;
      if (!followRedirects || !isRedirect || hop >= MAX_REDIRECTS) break;
      await response.body.dump();
      url = new URL(String(location), url).toString();
      validateChallengeUrl(url); // every hop gets the same checks as the first URL
    }

    const statusCode = response.statusCode;
    const content = await response.body.text();

    // Check if response is successful
    if (statusCode !== 200) {
      return {
        ok: false,
        content,
        statusCode,
        reasons: [`HTTP ${statusCode}: ${content || 'No content'}`],
      };
    }

    // If no expected value, just check that we got a response
    if (!expectedKeyAuth) {
      return {
        ok: true,
        content,
        statusCode,
      };
    }

    // Validate the content matches expected key authorization
    const trimmedContent = content.trim();
    if (trimmedContent === expectedKeyAuth) {
      return {
        ok: true,
        content: trimmedContent,
        statusCode,
      };
    }

    return {
      ok: false,
      content: trimmedContent,
      statusCode,
      reasons: [`Content mismatch: expected '${expectedKeyAuth}', got '${trimmedContent}'`],
    };
  } catch (error) {
    return {
      ok: false,
      reasons: [
        `Failed to fetch ${challengeUrl}: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
}
