import { describe, test, expect } from '@jest/globals';

const { handleCertCommand, externalAccountBinding } =
  await import('../../src/cli/commands/cert.js');
const { UsageError } = await import('../../src/cli/utils/errors.js');

describe('EAB from the environment (#142)', () => {
  test('flags win, else ACME_EAB_KID / ACME_EAB_HMAC_KEY', () => {
    const env = { ACME_EAB_KID: 'env-kid', ACME_EAB_HMAC_KEY: 'env-hmac' };
    expect(externalAccountBinding({}, env)).toEqual({ kid: 'env-kid', hmacKey: 'env-hmac' });
    expect(externalAccountBinding({ eabKid: 'k', eabHmacKey: 'h' }, env)).toEqual({
      kid: 'k',
      hmacKey: 'h',
    });
    expect(externalAccountBinding({}, {})).toBeUndefined();
  });

  test('half a pair is a usage error before any request', async () => {
    expect(() => externalAccountBinding({ eabKid: 'k' }, {})).toThrow(UsageError);
    expect(() => externalAccountBinding({}, { ACME_EAB_HMAC_KEY: 'h' })).toThrow(UsageError);
    await expect(
      handleCertCommand({ yes: true, domain: ['a.test'], email: 'a@b.test', eabKid: 'k' }),
    ).rejects.toThrow(/External Account Binding needs both/);
  });
});
