/**
 * Default configuration constants for ACME Love
 *
 * Centralized defaults for nonce management, rate limiting, and order polling.
 * These values are used as fallbacks when no explicit configuration is provided.
 */

// Nonce Manager defaults
export const NONCE_MAX_AGE_MS = 120_000; // 2 minutes
export const NONCE_MAX_POOL_SIZE = 32;
/** 0: no prefetch; one newNonce request per missing nonce (4.0, #151) */
export const NONCE_PREFETCH_LOW_WATER = 0;
export const NONCE_PREFETCH_HIGH_WATER = 10;
export const NONCE_WAITER_TIMEOUT_MS = 30_000; // 30 seconds

// Order polling defaults
export const ORDER_POLL_MAX_ATTEMPTS = 60;
export const ORDER_POLL_INTERVAL_MS = 5_000; // 5 seconds
/** Default overall waitOrder() timeout: the former 60 polls × 5 s */
export const ORDER_POLL_TIMEOUT_MS = ORDER_POLL_MAX_ATTEMPTS * ORDER_POLL_INTERVAL_MS;
/** Bounds for an order poll delay taken from the server's Retry-After */
export const ORDER_POLL_RETRY_AFTER_MIN_MS = 1_000;
export const ORDER_POLL_RETRY_AFTER_MAX_MS = 60_000;

// Opt-in rate-limit retry defaults (AcmeAccountOptions.retry)
export const RATE_LIMIT_MAX_RETRIES = 3;
export const RATE_LIMIT_MAX_WAIT_MS = 60_000; // 1 minute
