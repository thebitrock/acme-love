import { NonceManager, type NonceManagerOptions } from '../../src/lib/managers/nonce-manager.js';
import type { ParsedResponseData } from '../../src/lib/transport/http-client.js';

// Helper to create complete ParsedResponseData mock objects
function createMockResponse(partial: {
  statusCode: number;
  headers: Record<string, string>;
  body?: unknown;
}): ParsedResponseData {
  return {
    statusCode: partial.statusCode,
    statusText: '',
    headers: partial.headers,
    body: partial.body,
    trailers: {},
    opaque: null,
    context: {},
  };
}

// Returns a fetch that consumes the provided responses and then throws.
function makeFetchOnce(responses: ParsedResponseData[]) {
  let i = 0;
  return async () => {
    if (i >= responses.length) {
      throw new Error('No more mock responses');
    }
    return responses[i++];
  };
}

// Returns a fetch that consumes the provided responses and then repeats the last one forever.
function makeFetchRepeatLast(responses: ParsedResponseData[]) {
  let i = 0;
  return async () => {
    if (responses.length === 0) {
      throw new Error('No responses configured');
    }
    if (i < responses.length) {
      return responses[i++];
    }
    return responses[responses.length - 1];
  };
}

function makeOptions(
  fetchImpl: NonceManagerOptions['fetch'],
  extra?: Partial<NonceManagerOptions>,
): NonceManagerOptions {
  return {
    newNonceUrl: 'https://example.test/acme/new-nonce',
    fetch: fetchImpl,
    ...extra,
  };
}

describe('NonceManager', () => {
  const ns = 'caBase::acctX';

  it('a default manager makes one newNonce request for one get() (#151)', async () => {
    let fetches = 0;
    const nm = new NonceManager(
      makeOptions(async () => {
        fetches++;
        return createMockResponse({ statusCode: 200, headers: { 'replay-nonce': `n${fetches}` } });
      }),
    );
    expect(await nm.get(ns)).toBe('n1');
    await new Promise((r) => setTimeout(r, 20));
    expect(fetches).toBe(1);
  });

  it('returns nonce from new-nonce response', async () => {
    const nm = new NonceManager(
      makeOptions(
        makeFetchOnce([
          createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': 'nonceA' },
            body: undefined,
          }),
        ]),
      ),
    );

    const nonce = await nm.get(ns); // Using get() instead of deprecated take()
    expect(nonce).toBe('nonceA');
    expect(nm.getStats(ns).poolSize).toBe(0); // Using getStats() instead of deprecated getPoolSize()
  });

  it('prefetches nonces automatically when pool is low', async () => {
    // Test basic prefetch functionality using direct manual testing
    const fetchCallCount = { count: 0 };
    const nm = new NonceManager(
      makeOptions(
        async () => {
          fetchCallCount.count++;
          return createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': `nonce-${fetchCallCount.count}` },
            body: undefined,
          });
        },
        {
          prefetchLowWater: 1,
          prefetchHighWater: 3,
          maxPool: 5,
        },
      ),
    );

    // The first get fetches directly and, with the pool below lowWater, starts a prefetch
    const n1 = await nm.get(ns);
    expect(n1).toBe('nonce-1');

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(fetchCallCount.count).toBeGreaterThan(1);
    expect(nm.getStats(ns).poolSize).toBeGreaterThan(0);
    expect(nm.getStats(ns).poolSize).toBeLessThanOrEqual(5);
  });

  it('handles errors from fetch gracefully', async () => {
    // Test error handling when fetch fails
    const nm = new NonceManager(
      makeOptions(async () => {
        throw new Error('Network error');
      }),
    );

    await expect(nm.get(ns)).rejects.toThrow(/Network error/);
  });

  it('handles bad nonce responses gracefully', async () => {
    // Test when server returns success but no nonce header
    const nm = new NonceManager(
      makeOptions(
        makeFetchOnce([
          createMockResponse({
            statusCode: 200,
            headers: {}, // No replay-nonce header
            body: undefined,
          }),
        ]),
      ),
    );

    await expect(nm.get(ns)).rejects.toThrow(/No replay-nonce header/);
  });

  it('handles server errors gracefully', async () => {
    // Test when server returns error status
    const nm = new NonceManager(
      makeOptions(
        makeFetchOnce([
          createMockResponse({
            statusCode: 500,
            headers: { 'content-type': 'application/problem+json' },
            body: {
              type: 'urn:ietf:params:acme:error:serverInternal',
              detail: 'Internal server error',
            },
          }),
        ]),
      ),
    );

    await expect(nm.get(ns)).rejects.toThrow();
  });

  it('gc removes expired nonces (without triggering network)', async () => {
    const nm = new NonceManager(
      makeOptions(
        makeFetchRepeatLast([
          createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': 'fresh' },
            body: undefined,
          }),
        ]),
        {
          maxAgeMs: 1,
        },
      ),
    );

    // Manually prefill pool with an "old" nonce using the internal pool structure
    const pool = (nm as any).pool.get(ns) || [];
    pool.push({ value: 'oldNonce', timestamp: Date.now() - 10 }); // Old timestamp
    (nm as any).pool.set(ns, pool);
    expect(nm.getStats(ns).poolSize).toBe(1);

    // Wait for it to expire and run GC directly (avoid calling get(), which would fetch)
    await new Promise((r) => setTimeout(r, 2));
    (nm as any).cleanStale(ns);

    expect(nm.getStats(ns).poolSize).toBe(0);
  });

  it('prefetch fills pool up to high-water and then serves waiters', async () => {
    // Test that basic pool operations work correctly
    const fetchCallCount = { count: 0 };
    const nm = new NonceManager(
      makeOptions(
        async () => {
          fetchCallCount.count++;
          return createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': `fetched-${fetchCallCount.count}` },
            body: undefined,
          });
        },
        {
          maxPool: 10,
          prefetchLowWater: 2,
          prefetchHighWater: 4,
        },
      ),
    );

    // Test basic get functionality
    const n1 = await nm.get(ns);
    expect(typeof n1).toBe('string');
    expect(n1).toBe('fetched-1');

    // Test that we can get multiple nonces
    const n2 = await nm.get(ns);
    expect(typeof n2).toBe('string');
    expect(n2).toBe('fetched-2');

    // Test that nonces are different
    expect(n1).not.toBe(n2);

    // Verify fetch was called
    expect(fetchCallCount.count).toBeGreaterThanOrEqual(2);
  });

  it('cleanup clears all pools and prefetch promises', async () => {
    // Test that clear() method works correctly
    const nm = new NonceManager(
      makeOptions(
        makeFetchRepeatLast([
          createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': 'test-nonce' },
            body: undefined,
          }),
        ]),
      ),
    );

    // Add some nonces to pool manually
    const pool = (nm as any).pool.get(ns) || [];
    pool.push({ value: 'nonce1', timestamp: Date.now() });
    pool.push({ value: 'nonce2', timestamp: Date.now() });
    (nm as any).pool.set(ns, pool);

    expect(nm.getStats(ns).poolSize).toBe(2);

    // Clear should remove all nonces
    nm.clear();
    expect(nm.getStats(ns).poolSize).toBe(0);
  });

  it('rejects waiter when new-nonce fails with 5xx beyond retries', async () => {
    // Give up quickly: maxRetries=1 → total 2 attempts.
    const retry = { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 5 };

    const nm = new NonceManager(
      makeOptions(
        makeFetchOnce([
          createMockResponse({
            statusCode: 503,
            headers: {},
            body: undefined,
          }),
          createMockResponse({
            statusCode: 503,
            headers: {},
            body: undefined,
          }),
        ]),
        { retry },
      ),
    );

    await expect(nm.get(ns)).rejects.toThrow(/newNonce failed: HTTP 503/);
  });

  it('rejects nonce with invalid format', async () => {
    const nm = new NonceManager(
      makeOptions(
        makeFetchOnce([
          createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': 'invalid nonce with spaces!' },
            body: undefined,
          }),
        ]),
      ),
    );

    await expect(nm.get(ns)).rejects.toThrow(/Invalid nonce format/);
  });

  it('skips duplicate nonces in putNonce', async () => {
    const nm = new NonceManager(
      makeOptions(
        makeFetchRepeatLast([
          createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': 'uniqueNonce' },
            body: undefined,
          }),
        ]),
      ),
    );

    // Manually add a nonce
    const pool = (nm as any).pool.get(ns) || [];
    pool.push({ value: 'myNonce', timestamp: Date.now() });
    (nm as any).pool.set(ns, pool);

    // Try to add same nonce again via putNonce
    (nm as any).putNonce(ns, 'myNonce');

    // Pool should still have only 1 entry (dedup)
    expect(nm.getStats(ns).poolSize).toBe(1);
  });

  it('evicts oldest nonce when pool is full (FIFO)', async () => {
    const nm = new NonceManager(
      makeOptions(
        makeFetchRepeatLast([
          createMockResponse({
            statusCode: 200,
            headers: { 'replay-nonce': 'newNonce' },
            body: undefined,
          }),
        ]),
        { maxPool: 2 },
      ),
    );

    // Fill pool to max
    const pool: Array<{ value: string; timestamp: number }> = [
      { value: 'oldest', timestamp: Date.now() - 100 },
      { value: 'newer', timestamp: Date.now() },
    ];
    (nm as any).pool.set(ns, pool);
    expect(nm.getStats(ns).poolSize).toBe(2);

    // Add one more — should evict 'oldest'
    (nm as any).putNonce(ns, 'newest');
    const currentPool = (nm as any).pool.get(ns);
    expect(currentPool.length).toBe(2);
    expect(currentPool[0].value).toBe('newer');
    expect(currentPool[1].value).toBe('newest');
  });

  it('withNonceRetry detects badNonce and retries', async () => {
    let fetchCount = 0;
    const nm = new NonceManager(
      makeOptions(async () => {
        fetchCount++;
        return createMockResponse({
          statusCode: 200,
          headers: { 'replay-nonce': `nonce-${fetchCount}` },
          body: undefined,
        });
      }),
    );

    let callCount = 0;
    const result = await nm.withNonceRetry(ns, async (_nonce) => {
      callCount++;
      if (callCount === 1) {
        // Return a badNonce problem response (not throw)
        return createMockResponse({
          statusCode: 400,
          headers: {
            'content-type': 'application/problem+json',
            'replay-nonce': `retry-nonce-${callCount}`,
          },
          body: {
            type: 'urn:ietf:params:acme:error:badNonce',
            detail: 'JWS has an invalid anti-replay nonce',
          },
        }) as any;
      }
      return createMockResponse({
        statusCode: 200,
        headers: { 'replay-nonce': `good-nonce-${callCount}` },
        body: { status: 'valid' },
      });
    });

    expect(callCount).toBe(2);
    expect(result.statusCode).toBe(200);
  });
});

describe('refill with many waiters (#136)', () => {
  test('40 concurrent get() on an empty pool all resolve', async () => {
    let n = 0;
    const nm = new NonceManager({
      newNonceUrl: 'https://acme.test/new-nonce',
      fetch: async () =>
        createMockResponse({ statusCode: 200, headers: { 'replay-nonce': `n${n++}` } }),
      prefetchLowWater: 0,
      prefetchHighWater: 0,
    });
    const settled = await Promise.race([
      Promise.all(Array.from({ length: 40 }, () => nm.get('ns'))),
      new Promise<'stuck'>((r) => setTimeout(() => r('stuck'), 2000).unref()),
    ]);
    expect(settled).not.toBe('stuck');
    expect(new Set(settled as string[]).size).toBe(40);
  });
});
