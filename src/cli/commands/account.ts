import { confirm } from '@inquirer/prompts';
import { existsSync, renameSync, rmSync } from 'fs';
import { join } from 'path';
import { AcmeAccount, AcmeClient, generateKeyPair, type AcmeAccountObject } from '../../index.js';
import { heading, kv, symbols } from '../logger.js';
import {
  accountKeyAlgorithm,
  loadAccountKey,
  saveAccountKey,
  saveAccountKid,
} from '../utils/account-key.js';
import { parseAlgorithm } from '../utils/algorithms.js';
import { resolveDirectoryUrl, type DirectoryFlags } from '../utils/directories.js';
import { UsageError } from '../utils/errors.js';

/** Options shared by the `account` subcommands. */
export interface AccountCommandOptions extends DirectoryFlags {
  accountKey?: string;
  output?: string;
}

function keyPath(opts: AccountCommandOptions): string {
  return opts.accountKey || join(opts.output || './certificates', 'account-key.json');
}

/** Open the account of a key file; a file without a kid gets it from the CA (findAccount). */
async function openAccount(
  opts: AccountCommandOptions,
): Promise<{ account: AcmeAccount; path: string; directoryUrl: string }> {
  const path = keyPath(opts);
  if (!existsSync(path)) throw new UsageError(`Account key ${path} does not exist`);
  const directoryUrl = await resolveDirectoryUrl(opts);
  const { keys, kid } = await loadAccountKey(path, directoryUrl);
  const client = new AcmeClient(directoryUrl);
  const account = new AcmeAccount(client, keys, kid ? { kid } : {});
  if (!kid) {
    const { accountUrl } = await account.findAccount();
    saveAccountKid(path, accountUrl, directoryUrl);
  }
  return { account, path, directoryUrl };
}

function show(url: string, account: AcmeAccountObject): object {
  heading('Account');
  kv('URL', url);
  kv('Status', account.status);
  kv('Contact', account.contact?.join(', ') || '(none)');
  return { accountUrl: url, ...account };
}

/** `account show`: the account object (RFC 8555 §7.3.2, POST-as-GET). */
export async function handleAccountShow(opts: AccountCommandOptions): Promise<object> {
  const { account } = await openAccount(opts);
  return show(account.kid as string, await account.getAccount());
}

/** `account update --email ... | --clear-contact` (RFC 8555 §7.3.2). */
export async function handleAccountUpdate(
  opts: AccountCommandOptions & { email?: string[]; clearContact?: boolean },
): Promise<object> {
  const emails = (opts.email ?? [])
    .flatMap((e) => e.split(','))
    .map((e) => e.trim())
    .filter(Boolean);
  if (emails.length === 0 && !opts.clearContact) {
    throw new UsageError('Give --email (repeatable) or --clear-contact');
  }
  const { account } = await openAccount(opts);
  return show(account.kid as string, await account.updateAccount({ contact: emails }));
}

/**
 * `account rollover`: new key written to `<file>.next` first, the key change
 * sent, then `.next` replaces the file. A crash in between leaves the new key
 * on disk (RFC 8555 §7.3.5: the CA switches at once).
 */
export async function handleAccountRollover(
  opts: AccountCommandOptions & { algo?: string },
): Promise<object> {
  const { account, path, directoryUrl } = await openAccount(opts);
  const next = `${path}.next`;
  const generated = await generateKeyPair(
    accountKeyAlgorithm(parseAlgorithm(opts.algo || 'ec-p256')),
  );
  if (!generated.privateKey) throw new Error('Key generation failed');
  const newKeys = { privateKey: generated.privateKey, publicKey: generated.publicKey };
  await saveAccountKey(next, newKeys);
  saveAccountKid(next, account.kid as string, directoryUrl);
  try {
    await account.rolloverKey(newKeys);
  } catch (error) {
    rmSync(next, { force: true }); // the CA kept the old key; the new one is useless
    throw error;
  }
  renameSync(next, path);
  console.log(`${symbols.success} Account key rolled over; ${path} holds the new key`);
  return { accountUrl: account.kid, accountKey: path };
}

/** `account deactivate`: permanent (RFC 8555 §7.3.6); asks unless --yes. */
export async function handleAccountDeactivate(
  opts: AccountCommandOptions & { yes?: boolean },
): Promise<object> {
  const { account } = await openAccount(opts);
  if (
    !opts.yes &&
    !(await confirm({
      message: `Deactivate ${account.kid}? This cannot be undone.`,
      default: false,
    }))
  ) {
    console.log('Cancelled');
    return { deactivated: false };
  }
  const result = await account.deactivate();
  console.log(`${symbols.success} Account deactivated`);
  return { deactivated: true, ...show(account.kid as string, result) };
}
