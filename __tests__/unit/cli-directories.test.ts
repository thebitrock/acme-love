import { describe, it, expect } from '@jest/globals';
import { buildDirectoryChoices, friendlyDirectoryName } from '../../src/cli/utils/directories.js';
import { provider } from '../../src/directory.js';

describe('CLI directory choices', () => {
  it('does not offer the discontinued Buypass presets', () => {
    const urls = buildDirectoryChoices().map((c) => c.value);
    expect(urls).not.toContain(provider.buypass.production.directoryUrl);
    expect(urls).not.toContain(provider.buypass.staging.directoryUrl);
    expect(urls.some((u) => /buypass/i.test(u))).toBe(false);
  });

  it('still offers the working presets', () => {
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

  it('keeps the Buypass preset in the library API until 3.0', () => {
    expect(friendlyDirectoryName(provider.buypass.production.directoryUrl)).toBe(
      'Buypass Production',
    );
  });
});
