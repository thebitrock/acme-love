import { describe, it, expect, jest } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NonceManager } from '../../src/lib/managers/nonce-manager.js';
import { RateLimiter } from '../../src/lib/managers/rate-limiter.js';
import type { ParsedResponseData } from '../../src/lib/transport/http-client.js';

const FRESH = 'fresh-nonce-from-new-nonce-endpoint';
const SECRET = 'nonce-value-that-must-not-be-logged';

const reply = (statusCode: number, nonce: string, body: unknown = {}): ParsedResponseData =>
  ({
    statusCode,
    headers: {
      'replay-nonce': nonce,
      ...(statusCode >= 400 && { 'content-type': 'application/problem+json' }),
    },
    body,
  }) as unknown as ParsedResponseData;

const BAD_NONCE = {
  type: 'urn:ietf:params:acme:error:badNonce',
  detail: 'JWS has an invalid anti-replay nonce',
};

function manager() {
  const fetch = jest.fn(async () => reply(200, FRESH));
  const nm = new NonceManager({
    newNonceUrl: 'https://acme.test/new-nonce',
    fetch,
    prefetchLowWater: 0,
    prefetchHighWater: 0,
    rateLimiter: new RateLimiter({ minIntervalMs: 0 } as never),
  });
  return { nm, fetch };
}

describe('NonceManager cleanup (#55)', () => {
  it('returns the last badNonce response after maxAttempts, with a new nonce each time', async () => {
    const { nm } = manager();
    const used: string[] = [];
    let n = 0;
    const res = await nm.withNonceRetry('ns', async (nonce) => {
      used.push(nonce);
      return reply(400, `next-nonce-${++n}`, BAD_NONCE);
    });
    expect(res.statusCode).toBe(400);
    expect(used).toEqual([FRESH, 'next-nonce-1', 'next-nonce-2']);
  });

  it('does not pool a Replay-Nonce that is not base64url', async () => {
    const { nm, fetch } = manager();
    await nm.withNonceRetry('ns', async () => reply(200, 'not a valid nonce!'));
    expect(fetch).toHaveBeenCalledTimes(1);
    // the invalid header was ignored, so the next request fetches a new nonce
    expect(await nm.get('ns')).toBe(FRESH);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('never prints nonce values in debug output', () => {
    // The debug helpers read DEBUG at load and print through the process
    // console, which Jest does not capture: run a separate process.
    const script = `
      import { NonceManager } from './src/lib/managers/nonce-manager.ts';
      const reply = (nonce) => ({ statusCode: 200, headers: { 'replay-nonce': nonce }, body: {} });
      const nm = new NonceManager({
        newNonceUrl: 'https://acme.test/new-nonce',
        fetch: async () => reply('${FRESH}'),
        prefetchLowWater: 0,
        prefetchHighWater: 0,
      });
      await nm.withNonceRetry('ns', async () => reply('${SECRET}'));
      await nm.get('ns');
    `;
    // node + tsx's CLI directly: no npx, which is npx.cmd on Windows
    const tsx = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url));
    const output = execFileSync(process.execPath, [tsx, '--input-type=module', '-e', script], {
      env: { ...process.env, DEBUG: 'acme-love:nonce' },
      encoding: 'utf8',
    });
    expect(output).toContain('acme-love:nonce');
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain(FRESH);
  }, 30_000);
});
