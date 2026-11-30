import { describe, it, expect, afterEach } from '@jest/globals';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_ACCOUNT_KEY_PATH,
  handleCreateAccountKey,
} from '../../src/cli/commands/create-account-key.js';

describe('create-account-key default path (#188)', () => {
  const cwd = process.cwd();
  let dir: string;
  afterEach(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes certificates/account-key.json, where cert looks for it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'acme-love-key-'));
    process.chdir(dir);
    await handleCreateAccountKey({ algo: 'ec-p256' });
    expect(DEFAULT_ACCOUNT_KEY_PATH).toBe(join('certificates', 'account-key.json'));
    expect(existsSync(join(dir, 'certificates', 'account-key.json'))).toBe(true);
    expect(existsSync(join(dir, 'account-key.json'))).toBe(false);
  });
});
