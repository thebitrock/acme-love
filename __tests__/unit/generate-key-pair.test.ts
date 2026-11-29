import { describe, it, expect } from '@jest/globals';
import { AcmeAccount, AcmeClient, generateKeyPair, type AccountKeys } from '../../src/index.js';

async function accountFromGeneratedKeys(): Promise<AcmeAccount> {
  // Must compile without a cast (CI type-checks tests): privateKey is always present (#78)
  const keys: AccountKeys = await generateKeyPair({
    kind: 'ec',
    namedCurve: 'P-256',
    hash: 'SHA-256',
  });
  return new AcmeAccount(new AcmeClient('https://acme.test/dir'), keys);
}

describe('generateKeyPair', () => {
  it('returns keys that AcmeAccount accepts', async () => {
    const account = await accountFromGeneratedKeys();
    expect(account.keys.privateKey.type).toBe('private');
  });
});
