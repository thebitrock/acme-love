import { describe, test, expect } from '@jest/globals';
import { provider } from '../../src/directory.js';

describe('Directory Configuration', () => {
  test("should have Let's Encrypt staging configuration", () => {
    expect(provider.letsencrypt.staging).toBeDefined();
    expect(provider.letsencrypt.staging.directoryUrl).toBe(
      'https://acme-staging-v02.api.letsencrypt.org/directory',
    );
    expect(provider.letsencrypt.staging.name).toBe("Let's Encrypt Staging");
    expect(provider.letsencrypt.staging.environment).toBe('staging');
  });

  test("should have Let's Encrypt production configuration", () => {
    expect(provider.letsencrypt.production).toBeDefined();
    expect(provider.letsencrypt.production.directoryUrl).toBe(
      'https://acme-v02.api.letsencrypt.org/directory',
    );
    expect(provider.letsencrypt.production.name).toBe("Let's Encrypt Production");
    expect(provider.letsencrypt.production.environment).toBe('production');
  });

  test('should have multiple ACME providers', () => {
    expect(provider.letsencrypt).toBeDefined();
    expect(provider).not.toHaveProperty('buypass');
    expect(provider.zerossl).toBeDefined();
    expect(provider.google).toBeDefined();
  });
});
