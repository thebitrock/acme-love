/**
 * RFC 8555 Compliant Transport Layer
 *
 * High-performance HTTP transport layer for ACME protocol communication.
 * Features:
 * - Undici-based HTTP client for maximum performance
 * - Intelligent retry mechanisms with exponential backoff
 * - ACME-specific optimizations and headers
 * - Rate limiting and debugging support
 */

// Core HTTP client
export {
  AcmeHttpClient,
  type AcmeHttpClientOptions,
  type ParsedResponseData,
} from './http-client.js';

// Retry mechanisms
export {
  withRetry,
  isRetryableError,
  getRetryAfterMs,
  calculateRetryDelay,
  sleep,
  DEFAULT_RETRY_CONFIG,
  type RetryConfig,
} from './retry.js';
