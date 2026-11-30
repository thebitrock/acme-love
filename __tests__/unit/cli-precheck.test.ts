import { describe, it, expect } from '@jest/globals';
import { challengeFor, dnsCheckAttempts } from '../../src/cli/commands/cert.js';
import { UsageError } from '../../src/cli/utils/errors.js';
import { createSpinner } from '../../src/cli/logger.js';

const prep = {
  target: '_acme-challenge.example.test',
  value: 'v',
  additional: { token: 'tok' },
} as never;

describe('--dns-timeout and --no-precheck (#132)', () => {
  it('--dns-timeout sets the number of 5 s DNS checks', () => {
    expect(dnsCheckAttempts(undefined)).toBe(24);
    expect(dnsCheckAttempts('600')).toBe(120);
    expect(dnsCheckAttempts('7')).toBe(2);
    expect(() => dnsCheckAttempts('0')).toThrow(UsageError);
    expect(() => dnsCheckAttempts('ten')).toThrow(UsageError);
  });

  it.each(['dns-01', 'http-01'])(
    '--no-precheck: %s answers without a local check',
    async (type) => {
      const challenge = challengeFor(type, createSpinner(), { precheck: false, yes: true });
      // with a check this would query DNS / fetch the URL for minutes
      await expect(challenge.waitFor?.(prep)).resolves.toBeUndefined();
    },
  );
});
