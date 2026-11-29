import { describe, it, expect } from '@jest/globals';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { AcmeAccount, AcmeClient, generateKeyPair, type AccountKeys } from '../../src/index.js';

async function accountFromGeneratedKeys(): Promise<AcmeAccount> {
  // Must compile without a cast: privateKey is always present (#78)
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

  it('result type-checks as AccountKeys (ts-jest does not type-check, #49)', () => {
    const file = fileURLToPath(import.meta.url);
    const config = ts.getParsedCommandLineOfConfigFile(
      'tsconfig.json',
      {},
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: () => {},
      },
    );
    if (!config) throw new Error('tsconfig.json not found');
    const program = ts.createProgram([file], { ...config.options, noEmit: true });
    const errors = ts
      .getPreEmitDiagnostics(program, program.getSourceFile(file))
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(errors).toEqual([]);
  }, 60_000);
});
