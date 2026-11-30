import { describe, it, expect } from '@jest/globals';
import {
  buildDirectoryChoices,
  directoryFromFlags,
  friendlyDirectoryName,
} from '../../src/cli/utils/directories.js';
import { UsageError } from '../../src/cli/utils/errors.js';
import { provider } from '../../src/directory.js';

describe('CLI directory choices', () => {
  it('offers every preset', () => {
    const urls = buildDirectoryChoices().map((c) => c.value);
    expect(urls).toEqual(
      expect.arrayContaining([
        provider.letsencrypt.staging.directoryUrl,
        provider.letsencrypt.production.directoryUrl,
        provider.google.staging.directoryUrl,
        provider.google.production.directoryUrl,
        provider.zerossl.production.directoryUrl,
      ]),
    );
  });

  it('names a preset by its directory URL', () => {
    expect(friendlyDirectoryName(provider.letsencrypt.production.directoryUrl)).toBe(
      "Let's Encrypt Production",
    );
    expect(friendlyDirectoryName('https://unknown.test/dir')).toBeUndefined();
  });
});

describe('directory flags (#186)', () => {
  it('--staging/--production select the --provider environment', () => {
    expect(directoryFromFlags({ provider: 'google', staging: true })).toBe(
      provider.google.staging.directoryUrl,
    );
    expect(directoryFromFlags({ provider: 'google', production: true })).toBe(
      provider.google.production.directoryUrl,
    );
    expect(directoryFromFlags({ staging: true })).toBe(provider.letsencrypt.staging.directoryUrl);
    expect(directoryFromFlags({ provider: 'zerossl' })).toBe(
      provider.zerossl.production.directoryUrl,
    );
    expect(directoryFromFlags({})).toBeUndefined();
  });

  it.each([
    [{ staging: true, production: true }],
    [{ staging: true, env: 'production' }],
    [{ directory: 'https://ca.test/dir', staging: true }],
    [{ directory: 'https://ca.test/dir', provider: 'google' }],
    [{ provider: 'zerossl', staging: true }],
  ])('rejects %j', (flags) => {
    expect(() => directoryFromFlags(flags)).toThrow(UsageError);
  });
});
