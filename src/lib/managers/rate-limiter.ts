/**
 * Rate Limiter for ACME Operations
 *
 * Manages rate limiting and backoff for ACME protocol requests
 */

import { debugRateLimit } from '../utils/debug.js';
import { parseRetryAfterMs, retryAfterMsFromHeaders } from '../utils/retry-after.js';
import {
  RATE_LIMIT_MIN_INTERVAL_MS,
  RATE_LIMIT_MAX_RETRIES,
  RATE_LIMIT_BASE_DELAY_MS,
  RATE_LIMIT_MAX_DELAY_MS,
} from '../constants/defaults.js';

export interface RateLimiterOptions {
  /** Maximum number of retry attempts (default: 3) */
  maxRetries?: number;
  /** Base delay for exponential backoff in ms (default: 1000) */
  baseDelayMs?: number;
  /** Maximum delay between retries in ms (default: 5 minutes) */
  maxDelayMs?: number;
  /** Whether to respect Retry-After header from 503/429 responses (default: true) */
  respectRetryAfter?: boolean;
}

export interface RateLimitInfo {
  /** The endpoint that was rate limited */
  endpoint: string;
  /** Time when we can retry (Unix timestamp in milliseconds) */
  retryAfter: number;
  /** Original retry delay in seconds from server */
  retryDelaySeconds: number;
  /** Number of attempts made */
  attempts: number;
}

/**
 * Rate limit error with retry information
 */
export class RateLimitError extends Error {
  constructor(
    message: string,
    public readonly rateLimitInfo: RateLimitInfo,
  ) {
    super(message);
    this.name = 'RateLimitError';
  }
}

/**
 * ACME Rate Limiter
 *
 * Handles rate limiting and exponential backoff for ACME operations.
 * Respects server rate limit responses and implements client-side throttling.
 */
export class RateLimiter {
  private readonly opts: Required<RateLimiterOptions>;
  private readonly rateLimits = new Map<string, number>();
  private readonly pendingAcquires = new Map<string, Promise<void>>();
  private lastRequest = 0;
  private readonly minInterval = RATE_LIMIT_MIN_INTERVAL_MS;

  constructor(opts: RateLimiterOptions = {}) {
    this.opts = {
      maxRetries: RATE_LIMIT_MAX_RETRIES,
      baseDelayMs: RATE_LIMIT_BASE_DELAY_MS,
      maxDelayMs: RATE_LIMIT_MAX_DELAY_MS,
      respectRetryAfter: true,
      ...opts,
    };
  }

  /**
   * Acquire permission to make a request (with rate limiting)
   *
   * @param endpoint - Optional endpoint identifier for per-endpoint limiting
   */
  public async acquire(endpoint = 'default'): Promise<void> {
    // Queue behind earlier callers for this endpoint: each caller gets its own
    // slot, so the minimum interval and any Retry-After apply to every request.
    const previous = this.pendingAcquires.get(endpoint) ?? Promise.resolve();
    const current = previous.then(() => this.doAcquire(endpoint));
    this.pendingAcquires.set(endpoint, current);
    try {
      await current;
    } finally {
      if (this.pendingAcquires.get(endpoint) === current) {
        this.pendingAcquires.delete(endpoint);
      }
    }
  }

  /**
   * Internal acquire logic without coordination
   */
  private async doAcquire(endpoint: string): Promise<void> {
    const now = Date.now();

    // Check if this endpoint is currently rate limited
    const rateLimitedUntil = this.rateLimits.get(endpoint);
    if (rateLimitedUntil && now < rateLimitedUntil) {
      const waitMs = rateLimitedUntil - now;
      const waitSeconds = Math.ceil(waitMs / 1000);
      const expiresAt = new Date(rateLimitedUntil).toISOString();
      debugRateLimit(
        'RATE LIMIT WAIT: endpoint=%s waiting=%dms (%ds remaining until retry-after expires at %s)',
        endpoint,
        waitMs,
        waitSeconds,
        expiresAt,
      );
      await this.sleep(waitMs);
    }

    // Enforce minimum interval between requests (measured after any Retry-After wait)
    const timeSinceLastRequest = Date.now() - this.lastRequest;
    if (timeSinceLastRequest < this.minInterval) {
      const waitMs = this.minInterval - timeSinceLastRequest;
      debugRateLimit('Enforcing minimum interval, waiting %dms', waitMs);
      await this.sleep(waitMs);
    }

    this.lastRequest = Date.now();
    debugRateLimit('Acquired rate limit token for endpoint %s', endpoint);
  }

  /**
   * Record a rate limit response from the server
   *
   * @param endpoint - The endpoint that was rate limited
   * @param retryAfterSeconds - Seconds to wait before retrying
   */
  public recordRateLimit(endpoint: string, retryAfterSeconds: number): void {
    const retryAfter = Date.now() + retryAfterSeconds * 1000;
    this.rateLimits.set(endpoint, retryAfter);

    debugRateLimit(
      'RATE LIMIT RECORDED: endpoint=%s retry-after=%ds (wait=%dms, expires=%s)',
      endpoint,
      retryAfterSeconds,
      retryAfterSeconds * 1000,
      new Date(retryAfter).toISOString(),
    );

    // Clean up expired rate limits periodically (unref so it doesn't block exit)
    const timer = setTimeout(
      () => {
        this.cleanupExpiredLimits();
      },
      retryAfterSeconds * 1000 + 1000,
    );
    if (typeof timer === 'object' && 'unref' in timer) timer.unref();
  }

  /**
   * Execute a function with automatic retry and rate limiting
   *
   * @param fn - Function to execute
   * @param endpoint - Endpoint identifier for rate limiting
   * @returns Promise resolving to function result
   */
  public async executeWithRetry<T>(fn: () => Promise<T>, endpoint = 'default'): Promise<T> {
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= this.opts.maxRetries + 1; attempt++) {
      try {
        await this.acquire(endpoint);
        return await fn();
      } catch (error) {
        lastError = error as Error;

        // Check if this is a rate limit error
        if (this.isRateLimitError(error)) {
          const retryAfter = this.extractRetryAfter(error);

          debugRateLimit(
            'Rate limit detected for endpoint %s, retry-after: %d seconds, attempt %d/%d',
            endpoint,
            retryAfter,
            attempt,
            this.opts.maxRetries + 1,
          );

          if (retryAfter > 0) {
            this.recordRateLimit(endpoint, retryAfter);
          }

          // If we've exhausted retries for a rate limit error, throw RateLimitError
          if (attempt > this.opts.maxRetries) {
            debugRateLimit(
              'Max retries exceeded for rate limit on endpoint %s after %d attempts, final retry-after: %d seconds',
              endpoint,
              attempt,
              retryAfter,
            );
            throw new RateLimitError(
              `Rate limit exceeded for ${endpoint} after ${this.opts.maxRetries + 1} attempts`,
              {
                endpoint,
                retryAfter: Date.now() + retryAfter * 1000,
                retryDelaySeconds: retryAfter,
                attempts: attempt,
              },
            );
          }
        } else {
          // For non-rate-limit errors, don't retry - throw immediately
          throw error;
        }

        // Calculate exponential backoff delay
        const delay = Math.min(
          this.opts.baseDelayMs * Math.pow(2, attempt - 1),
          this.opts.maxDelayMs,
        );

        debugRateLimit(
          'RATE LIMIT RETRY: attempt=%d/%d endpoint=%s retry-after=%ds retrying-in=%dms error=%s',
          attempt,
          this.opts.maxRetries + 1,
          endpoint,
          this.extractRetryAfter(error),
          delay,
          (error as Error).message,
        );

        await this.sleep(delay);
      }
    }

    throw lastError;
  }

  /**
   * Check if an error indicates rate limiting
   */
  private isRateLimitError(error: unknown): boolean {
    if (error instanceof RateLimitError) {
      return true;
    }

    // HTTP 429 or 503 status (direct or nested in response). Messages are not
    // inspected: wording is not a reliable signal.
    if (error && typeof error === 'object') {
      const errorObj = error as { status?: number; response?: { status?: number } };
      const status = errorObj.status || errorObj.response?.status;
      if (status === 429 || status === 503) {
        return true;
      }
    }

    return false;
  }

  /**
   * Extract retry-after value from error
   */
  private extractRetryAfter(error: unknown): number {
    if (error instanceof RateLimitError) {
      return error.rateLimitInfo.retryDelaySeconds;
    }
    if (!error || typeof error !== 'object') {
      return 0;
    }

    const errorObj = error as {
      retryAfter?: unknown;
      headers?: Record<string, unknown>;
      response?: { headers?: Record<string, unknown> };
    };

    // RateLimitedError (from a problem document) carries a Date
    if (errorObj.retryAfter instanceof Date) {
      return Math.max(0, Math.ceil((errorObj.retryAfter.getTime() - Date.now()) / 1000));
    }
    // Plain seconds, or a raw Retry-After value
    const direct = parseRetryAfterMs(errorObj.retryAfter);
    if (direct !== null) {
      return Math.ceil(direct / 1000);
    }

    const fromHeaders = retryAfterMsFromHeaders(errorObj.headers ?? errorObj.response?.headers);
    return fromHeaders === null ? 0 : Math.ceil(fromHeaders / 1000);
  }

  /**
   * Clean up expired rate limit entries
   */
  private cleanupExpiredLimits(): void {
    const now = Date.now();
    const expired: string[] = [];
    for (const [endpoint, retryAfter] of this.rateLimits.entries()) {
      if (now >= retryAfter) {
        this.rateLimits.delete(endpoint);
        expired.push(endpoint);
      }
    }
    if (expired.length > 0) {
      debugRateLimit('RATE LIMIT CLEANUP: expired endpoints=%j', expired);
    }
  }

  /**
   * Sleep for specified milliseconds
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Get current rate limit status
   */
  public getStatus(): { rateLimitedEndpoints: string[]; nextAvailable: number | null } {
    const now = Date.now();
    const rateLimitedEndpoints: string[] = [];
    let nextAvailable: number | null = null;

    for (const [endpoint, retryAfter] of this.rateLimits.entries()) {
      if (now < retryAfter) {
        rateLimitedEndpoints.push(endpoint);
        if (nextAvailable === null || retryAfter < nextAvailable) {
          nextAvailable = retryAfter;
        }
      }
    }

    return { rateLimitedEndpoints, nextAvailable };
  }

  /**
   * Clear all rate limit state
   */
  public clear(): void {
    this.rateLimits.clear();
    this.pendingAcquires.clear();
    debugRateLimit('Cleared all rate limit state');
  }

  /**
   * Get rate limit status for a specific endpoint (legacy compatibility)
   */
  public getRateLimitStatus(endpoint: string): { isLimited: boolean; retryAfter?: number } {
    const retryAfter = this.rateLimits.get(endpoint);
    if (retryAfter && Date.now() < retryAfter) {
      return { isLimited: true, retryAfter };
    }
    return { isLimited: false };
  }

  /**
   * Clear rate limit for a specific endpoint (legacy compatibility)
   */
  public clearRateLimit(endpoint: string): void {
    this.rateLimits.delete(endpoint);
    debugRateLimit('Cleared rate limit for endpoint %s', endpoint);
  }

  /**
   * Get known ACME endpoints (legacy compatibility)
   */
  public static getKnownEndpoints(): {
    readonly NEW_NONCE: '/acme/new-nonce';
    readonly NEW_ACCOUNT: '/acme/new-account';
    readonly NEW_ORDER: '/acme/new-order';
    readonly REVOKE_CERT: '/acme/revoke-cert';
    readonly RENEWAL_INFO: '/acme/renewal-info';
    readonly ACME_GENERAL: '/acme/*';
    readonly DIRECTORY: '/directory';
  } {
    return {
      NEW_NONCE: '/acme/new-nonce',
      NEW_ACCOUNT: '/acme/new-account',
      NEW_ORDER: '/acme/new-order',
      REVOKE_CERT: '/acme/revoke-cert',
      RENEWAL_INFO: '/acme/renewal-info',
      ACME_GENERAL: '/acme/*',
      DIRECTORY: '/directory',
    } as const;
  }
}
