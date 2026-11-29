/**
 * Default configuration constants for ACME Love
 *
 * Centralized defaults for nonce management, rate limiting, and order polling.
 * These values are used as fallbacks when no explicit configuration is provided.
 */

// Nonce Manager defaults
export const NONCE_MAX_AGE_MS = 120_000; // 2 minutes
export const NONCE_MAX_POOL_SIZE = 32;
export const NONCE_PREFETCH_LOW_WATER = 5;
export const NONCE_PREFETCH_HIGH_WATER = 10;
export const NONCE_WAITER_TIMEOUT_MS = 30_000; // 30 seconds

// Order polling defaults
export const ORDER_POLL_MAX_ATTEMPTS = 60;
export const ORDER_POLL_INTERVAL_MS = 5_000; // 5 seconds

// Opt-in rate-limit retry defaults (AcmeAccountOptions.retry)
export const RATE_LIMIT_MAX_RETRIES = 3;
export const RATE_LIMIT_MAX_WAIT_MS = 60_000; // 1 minute
