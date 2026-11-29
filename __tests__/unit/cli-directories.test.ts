import { describe, it, expect } from '@jest/globals';
import { buildDirectoryChoices, friendlyDirectoryName } from '../../src/cli/utils/directories.js';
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
