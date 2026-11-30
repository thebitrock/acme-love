import { confirm } from '@inquirer/prompts';
import { existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { generateKeyPair } from '../../index.js';
import { parseAlgorithm, selectAlgorithm } from '../utils/algorithms.js';
import { accountKeyAlgorithm, saveAccountKey } from '../utils/account-key.js';

/** Options accepted by the create-account-key command. */
export interface CreateAccountKeyOptions {
  /** Key file; default ./certificates/account-key.json, where cert, renew and revoke look */
  output?: string;
  algo?: string;
}

/** Where `cert`, `renew`, `revoke` and `account` look for the key by default. */
export const DEFAULT_ACCOUNT_KEY_PATH = join('certificates', 'account-key.json');

/** Generate a new ACME account key pair and save as JSON (JWK). */
export async function handleCreateAccountKey(options: CreateAccountKeyOptions) {
  console.log('Creating ACME account key...');
  const outputPath = options.output || DEFAULT_ACCOUNT_KEY_PATH;
  if (existsSync(outputPath)) {
    const overwrite = await confirm({
      message: `Key exists at ${outputPath}. Overwrite?`,
      default: false,
    });
    if (!overwrite) {
      console.log('Cancelled');
      return;
    }
  }
  mkdirSync(dirname(outputPath), { recursive: true });
  const algo = options.algo ? parseAlgorithm(options.algo) : await selectAlgorithm('account');
  const keyPair = await generateKeyPair(accountKeyAlgorithm(algo));
  if (!keyPair.privateKey || !keyPair.publicKey) throw new Error('Key generation failed');
  await saveAccountKey(outputPath, {
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
  });
  console.log(`Account key created: ${outputPath}`);
}
