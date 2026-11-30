# ACME Love - Rate Limit Management Guide

## Overview

ACME servers say when to slow down: a `429` (or `503`) response with a `Retry-After` header (RFC 8555 §6.6). ACME Love surfaces that as `RateLimitedError` and can, if you opt in, wait and retry for you. It does not throttle requests on the client side.

## Core Let's Encrypt Limits

### 1. General Request Limits (per IP address)

- `/acme/new-nonce`: 20 requests/sec, 10 sec block
- `/acme/new-order`: 300 requests/sec, 200 sec block
- `/acme/*` (general): 250 requests/sec, 125 sec block

### 2. Account Registration Limits

- New registrations per IP: 10 per 3 hours

### 3. Certificate Issuance Limits

- New orders per account: 300 per 3 hours
- Authorization failures: 5 per hour per domain
- Duplicate certificates: 5 per domain set per 7 days

## How ACME Love handles rate limits

### newNonce

`NonceManager` fetches nonces with `withRetry` (from `transport/retry.ts`). Network errors and HTTP 408/429/5xx are retried with exponential backoff, and a `Retry-After` header is honoured. Tune it with the `retry` option:

```typescript
import { NonceManager, type FetchLike } from 'acme-love';

const fetchNonce: FetchLike = async (url) => {
  const res = await fetch(url, { method: 'HEAD' });
  return { statusCode: res.status, headers: Object.fromEntries(res.headers), body: undefined };
};

const nonceManager = new NonceManager({
  newNonceUrl,
  fetch: fetchNonce,
  retry: { maxRetries: 5, baseDelayMs: 1_000, maxDelayMs: 30_000 },
});
```

### All other requests (opt-in)

By default `newAccount`, `newOrder`, `finalize`, polling and the other signed requests are **not** retried: a 429 throws `RateLimitedError` at once. To wait and retry, pass `retry` to `AcmeAccount`:

```typescript
import { AcmeAccount, RateLimitedError } from 'acme-love';

const account = new AcmeAccount(client, keys, {
  retry: { rateLimited: true, maxRetries: 3, maxWaitMs: 60_000 },
});
```

- A 429 or 503 response is retried after its `Retry-After` (or exponential backoff from 1 s when the header is missing). Each attempt is re-signed with a fresh nonce.
- `maxRetries` (default 3) caps the retries after the first attempt.
- `maxWaitMs` (default 60 000) caps a single wait. A longer `Retry-After` (Let's Encrypt often answers hours for issuance limits) is not waited for: the call throws `RateLimitedError` at once.
- When retries run out, the call throws `RateLimitedError` as it would without the option.

### RateLimitedError

```typescript
try {
  await account.createOrder(['example.com']);
} catch (error) {
  if (error instanceof RateLimitedError) {
    // From the Retry-After header of the last response
    console.log(error.retryAfter, error.getRetryAfterSeconds(), error.detail);
  }
}
```

### Debug logging

```bash
DEBUG="acme-love:*" node your-app.js      # everything
DEBUG="acme-love:http" node your-app.js   # retries are logged here
DEBUG="acme-love:nonce" node your-app.js  # nonce pool
```

## Best practices

- Develop and test against Let's Encrypt **staging**: its limits are much higher (30 000 registrations per IP per 3 hours, 300 000 new orders per 3 hours).
- Reuse one account key instead of registering a new account per run.
- Limit parallel orders per account; renew well before expiry instead of in bursts.
- Each set of names can get 5 duplicate certificates per 7 days: store and reuse certificates.

## Migrating from 2.x

`RateLimiter`, `RateLimiterOptions`, `RateLimitError` and `NonceManagerOptions.rateLimiter` were removed in 3.0.

| 2.x                                                                                                | 3.0                                                                           |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `new NonceManager({ ..., rateLimiter: new RateLimiter({ maxRetries, baseDelayMs, maxDelayMs }) })` | `new NonceManager({ ..., retry: { maxRetries, baseDelayMs, maxDelayMs } })`   |
| `RateLimitError` after newNonce retries run out                                                    | the last error (`newNonce failed: HTTP 429`, with `statusCode` and `headers`) |
| `rateLimiter.executeWithRetry(fn)`                                                                 | `withRetry(fn, config)`                                                       |
| `getRateLimitStatus()`, `clearRateLimit()`, `getKnownEndpoints()`, `getStatus()`                   | none: ACME Love keeps no rate-limit state                                     |
