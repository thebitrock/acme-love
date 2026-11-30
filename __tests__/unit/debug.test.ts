import { describe, test, expect, jest, afterEach } from '@jest/globals';
import { createDebugger, debugEnabled } from '../../src/lib/utils/debug.js';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('debug (#137)', () => {
  test.each([
    ['acme-love:*', true],
    ['acme-love:http', true],
    ['*', true],
    ['express:*,acme-love:http', true],
    ['express:*', false],
    ['acme-love:nonce', false],
    ['acme-love:httpx', false],
    ['', false],
  ])('DEBUG=%s enables http: %s', (env, on) => {
    expect(debugEnabled(env, 'http')).toBe(on);
  });

  test('writes to stderr, never stdout', () => {
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const out = jest.spyOn(process.stdout, 'write');
    const log = jest.spyOn(console, 'log');
    createDebugger('http', 'acme-love:http')('GET %s', 'https://x');
    expect(err).toHaveBeenCalledWith(expect.stringMatching(/acme-love:http GET https:\/\/x\n$/));
    expect(out).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});
