import { describe, it, expect, afterEach } from '@jest/globals';
import { NonceManager } from '../../src/lib/managers/nonce-manager.js';
import { NonceError } from '../../src/lib/errors/acme-operation-errors.js';
import type { ParsedResponseData } from '../../src/lib/transport/http-client.js';

/**
 * fetch that stalls until released, so get() calls queue up as waiters.
 * After releaseAll(), later calls answer at once: the rate limiter spaces
 * fetches by its minimum interval, so some may start after the release.
 */
function stalledFetch() {
  const ok = {
    statusCode: 200,
    statusText: 'OK',
    headers: { 'replay-nonce': 'released-nonce-value-0123456789' },
    body: null,
  } as unknown as ParsedResponseData;
  const releases: Array<(r: ParsedResponseData) => void> = [];
  let released = false;
  const fetch = (): Promise<ParsedResponseData> =>
    released
      ? Promise.resolve(ok)
      : new Promise((resolve) => {
          releases.push(resolve);
        });
  const releaseAll = () => {
    released = true;
    releases.splice(0).forEach((release) => release(ok));
  };
  return { fetch, releaseAll };
}

/** Resolve to 'pending' if the promise has not settled within a few macrotasks. */
async function state(p: Promise<unknown>): Promise<string> {
  let settled = 'pending';
  p.then(
    () => (settled = 'resolved'),
    () => (settled = 'rejected'),
  );
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  return settled;
}

describe('NonceManager clear() / clearNamespace() with pending waiters', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    cleanups.splice(0).forEach((fn) => fn());
  });

  function setup() {
    const { fetch, releaseAll } = stalledFetch();
    const nm = new NonceManager({
      newNonceUrl: 'https://acme.test/new-nonce',
      fetch,
      prefetchLowWater: 0,
    });
    cleanups.push(() => {
      nm.clear();
      releaseAll();
    });
    return { nm, releaseAll };
  }

  it('clear() rejects every waiter in every namespace at once', async () => {
    const { nm } = setup();
    const a1 = nm.get('a');
    const a2 = nm.get('a');
    const b1 = nm.get('b');
    expect(await state(a1)).toBe('pending');

    nm.clear();

    await expect(a1).rejects.toBeInstanceOf(NonceError);
    await expect(a2).rejects.toThrow('cleared');
    await expect(b1).rejects.toBeInstanceOf(NonceError);
  });

  it('clearNamespace() rejects that namespace only', async () => {
    const { nm, releaseAll } = setup();
    const a1 = nm.get('a');
    const b1 = nm.get('b');
    expect(await state(a1)).toBe('pending');

    nm.clearNamespace('a');

    await expect(a1).rejects.toBeInstanceOf(NonceError);
    expect(await state(b1)).toBe('pending');

    releaseAll();
    await expect(b1).resolves.toBe('released-nonce-value-0123456789');
  });

  it('keeps working after clear(): a new get() is served', async () => {
    const { nm, releaseAll } = setup();
    const first = nm.get('a');
    expect(await state(first)).toBe('pending');
    nm.clear();
    await expect(first).rejects.toBeInstanceOf(NonceError);

    const second = nm.get('a');
    expect(await state(second)).toBe('pending');
    releaseAll();
    await expect(second).resolves.toBe('released-nonce-value-0123456789');
  });
});
