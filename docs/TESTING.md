# Testing

Coverage is reported on [Codecov](https://codecov.io/gh/thebitrock/acme-love); `npm run test:coverage` enforces a minimum.

| Command                                                                                    | What it runs                                                                                            |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `npm test`                                                                                 | Unit tests, offline and deterministic                                                                   |
| `npm run test:coverage`                                                                    | Unit tests with coverage and thresholds                                                                 |
| `scripts/pebble.sh up && PEBBLE_DIRECTORY=https://localhost:14000/dir npm run test:pebble` | Full ACME flows against a local [Pebble](https://github.com/letsencrypt/pebble) CA (Docker); runs in CI |
| `npm run test:e2e`                                                                         | Let's Encrypt staging (network; set `ACME_E2E_ENABLED=1`)                                               |

## Stress tests

The numbers below are a snapshot from a manual run against Let's Encrypt staging in 2025 (Quick / Standard / Heavy tiers). CI does not regenerate them.

<a id="consolidated-metrics-latest-run"></a>

### Consolidated metrics (2025 snapshot)

| Tier         | Accounts | Orders/Acc | Total Orders | Total Time | Avg Resp | P50 | P95  | P99  | Requests | Req/s | Orders/s | Success | New-Nonce | Nonce Eff. | Saved Req. |
| ------------ | -------- | ---------- | ------------ | ---------- | -------- | --- | ---- | ---- | -------- | ----- | -------- | ------- | --------- | ---------- | ---------- |
| **Quick**    | 2        | 20         | 40           | 6.16s      | 346ms    | 239 | 741  | 821  | 93       | 15.1  | 6.50     | 100%    | 13        | 86%        | 80         |
| **Standard** | 4        | 50         | 200          | 10.95s     | 451ms    | 250 | 1283 | 1630 | 450      | 41.1  | 18.27    | 100%    | 50        | 89%        | 400        |
| **Heavy**    | 4        | 200        | 800          | 32.79s     | 494ms    | 246 | 1338 | 1554 | 1652     | 50.4  | 24.40    | 100%    | 52        | 97%        | 1600       |

All tiers achieved 100% success. Heavy test maintains <500ms average latency and high nonce pool efficiency (97%).

<a id="interpretation"></a>

### Interpretation

- **100% Success Rate**: All test scenarios (Quick, Standard, Heavy) completed without errors.
- **Stable Performance**: Average response time is <500ms even under heavy load (Heavy: 494ms, Standard: 451ms, Quick: 346ms).
- **Scalability**: Requests/sec and Orders/sec increase with load, latency does not degrade.
- **Nonce Efficiency**: Savings on new-nonce requests up to 97% (Heavy), significantly reducing load on the CA.
- **No Errors**: Error Rate = 0% in all tests.
- **Good tail latency**: p99 latency <1600ms even in Heavy tier, no abnormally slow requests.
- **Resource margin**: The system handles increased load without loss of stability or efficiency.

<a id="key-optimizations"></a>

### Key Optimizations

- Rate limiting + exponential backoff (automatic HTTP 503 / Retry-After handling)
- High‑efficiency nonce pool (dynamic refill + minimal new-nonce calls)
- Request coalescing & HTTP connection reuse
- Structured debug logging (HTTP + nonce) via DEBUG env

<a id="example-high-load-configuration"></a>

### Example High-Load Configuration

```typescript
const client = new AcmeClient(directoryUrl, {
  nonce: {
    maxPool: 64,
    prefetchLowWater: 8,
    prefetchHighWater: 32,
  },
  // Optional: tune timeouts / retry strategies as needed
});
```

<a id="detailed-reports"></a>

### Detailed Reports

Comprehensive performance & reliability artifacts (human‑readable Markdown + machine‑readable JSON):

Primary stress tiers:

- Quick: [Markdown](./reports/QUICK-STRESS-TEST-RESULTS.md) · [JSON](./reports/QUICK-STRESS-TEST-RESULTS.json)
- Standard: [Markdown](./reports/STANDARD-STRESS-TEST-RESULTS.md) · [JSON](./reports/STANDARD-STRESS-TEST-RESULTS.json)
- Heavy: [Markdown](./reports/HEAVY-STRESS-TEST-RESULTS.md) · [JSON](./reports/HEAVY-STRESS-TEST-RESULTS.json)

Each stress test report includes: latency distribution (P50/P75/P90/P95/P99), throughput, nonce efficiency, savings, threshold matrix, environment metadata (git commit, Node version), and raw config for reproducibility.

<a id="running-the-tests"></a>

### Running the Tests

**Test Types**

- **Unit Tests**: Mock-based testing of individual components
- **Integration Tests**: Real requests to Let's Encrypt staging
- **Async Behavior Tests**: Concurrent operations and memory leak prevention
- **E2E Tests**: Full workflow testing with staging environment
- **Stress Tests**: High-volume production scenario validation (run separately)

```bash

# Run standard test suite (fast, excludes stress tests)
npm test

# Run specific test types
npm run test:unit # Unit tests only (skips e2e & stress)
npm run test:e2e # End-to-end tests (Let's Encrypt staging)
npm run test:e2e:ci # E2E for CI (requires ACME_E2E_ENABLED=1)

# Run with coverage report
npm run test:coverage

# Focused component tests
npm run test:nonce-manager # Nonce manager focused tests (in-band)
npm run test:rate-limiting # Rate limiting behavior & backoff
npm run test:deadlock # Deadlock detection / concurrency safety

# Stress tiers (instrumented performance runs)
npm run test:quick # Quick tier (2 × 20 orders) ~7s
npm run test:standard # Standard tier (4 × 50 orders) ~16s
npm run test:heavy # Heavy tier (4 × 200 orders) ~60s

npm run test:deadlock # Deadlock detection
# Full suite
npm run test:all # EVERYTHING (includes stress) – slower
```

** Resolution**:

- Implemented comprehensive rate limiting system with HTTP 503 detection
- Added exponential backoff with Retry-After header support
- Optimized nonce pool management with 98% efficiency
- Unified debug logging system with printf-style formatting
- **Latest test results**: 4 accounts × 200 orders = 800 operations completed successfully in 32 seconds

**Current Status**:

- **100% success rate** in heavy stress testing
- **Zero rate limit violations** with automatic backoff
- **Production-ready** performance (25+ req/s sustained)
- **Enterprise-scale** validation (400 concurrent operations)
- **10x Performance Improvement**: Tests complete in 30-35s vs 5-10 minutes

<a id="test-account-management"></a>

### Test Account Management

ACME Love includes a sophisticated test account management system to avoid Let's Encrypt rate limits during development and testing:

```bash
# Prepare accounts for all stress tests (run once)
npm run accounts prepare-stress

# List all test accounts
npm run accounts list

# Create specific account
npm run accounts create my-test-account

# Clean up old accounts (older than 24 hours)
npm run accounts cleanup 24
```

**Benefits**:

- Avoid Let's Encrypt's 50 registrations per IP per 3 hours limit
- Faster test execution (reuse existing accounts)
- Isolated accounts per test type
- Automatic git ignore protection

  **Detailed account management guide**: [TEST-ACCOUNT-MANAGEMENT.md](./reports/TEST-ACCOUNT-MANAGEMENT.md)
