import { select, input } from '@inquirer/prompts';
import { provider } from '../../index.js';
import type { AcmeProvider, AcmeDirectoryEntry } from '../../index.js';
import { UsageError } from './errors.js';

/** Build interactive choices for the bundled ACME directory endpoints. */
export function buildDirectoryChoices() {
  const choices: { name: string; value: string }[] = [];
  for (const [providerKey, providerData] of Object.entries(provider)) {
    for (const [envKey, envData] of Object.entries(
      providerData as Record<string, { name: string; directoryUrl: string }>,
    )) {
      choices.push({
        name: `${envData.name} (${providerKey}/${envKey})`,
        value: envData.directoryUrl,
      });
    }
  }
  choices.sort((a, b) => a.name.localeCompare(b.name));
  return choices;
}

/** Flags that choose the ACME directory. */
export interface DirectoryFlags {
  staging?: boolean | undefined;
  production?: boolean | undefined;
  directory?: string | undefined;
  /** Preset name: letsencrypt, google, zerossl */
  provider?: string | undefined;
  /** staging or production (default production) */
  env?: string | undefined;
  /** No prompts: a missing directory flag is a usage error. */
  yes?: boolean | undefined;
  json?: boolean | undefined;
}

/** Whether any flag selects the directory, so no prompt is needed. */
export function hasDirectoryFlag(opts: DirectoryFlags): boolean {
  return Boolean(opts.staging || opts.production || opts.directory || opts.provider || opts.env);
}

/** Directory URL of a preset; throws UsageError listing the valid combinations. */
export function presetUrl(name: string, env = 'production'): string {
  const presets = provider as unknown as Record<string, Record<string, AcmeDirectoryEntry>>;
  const entry = presets[name]?.[env];
  if (!entry) {
    const valid = Object.entries(presets).flatMap(([p, envs]) =>
      Object.keys(envs).map((e) => `${p}/${e}`),
    );
    throw new UsageError(
      `Unknown --provider/--env "${name}/${env}"; use one of: ${valid.join(', ')}`,
    );
  }
  return entry.directoryUrl;
}

/**
 * Directory from the flags, or undefined when none is given. `--staging` and
 * `--production` are the environment of `--provider` (Let's Encrypt without it);
 * contradicting combinations are a UsageError.
 */
export function directoryFromFlags(opts: DirectoryFlags): string | undefined {
  if (opts.staging && opts.production) {
    throw new UsageError('Use either --staging or --production, not both');
  }
  const envFlag = opts.staging ? 'staging' : opts.production ? 'production' : undefined;
  if (envFlag && opts.env && opts.env !== envFlag) {
    throw new UsageError(`--${envFlag} contradicts --env ${opts.env}`);
  }
  if (opts.directory) {
    if (envFlag || opts.provider || opts.env) {
      throw new UsageError(
        '--directory cannot be combined with --provider, --env, --staging or --production',
      );
    }
    return opts.directory;
  }
  if (!envFlag && !opts.provider && !opts.env) return undefined;
  return presetUrl(opts.provider ?? 'letsencrypt', envFlag ?? opts.env);
}

/**
 * Resolve an ACME directory URL using flags or interactive selection.
 * @returns The chosen directory URL.
 */
export async function resolveDirectoryUrl(opts: DirectoryFlags): Promise<string> {
  const flagged = directoryFromFlags(opts);
  if (flagged) return flagged;
  // A menu under cron or CI would fail with an unhelpful prompt error (exit 1).
  if (opts.yes || opts.json || !process.stdin.isTTY) {
    const why = opts.json ? '--json' : opts.yes ? '--yes' : 'a non-interactive run';
    throw new UsageError(
      `--staging, --production, --directory or --provider is required with ${why}`,
    );
  }
  const directoryChoices = buildDirectoryChoices();
  const envChoice = await select({
    message: 'Select ACME directory:',
    choices: [...directoryChoices, { name: 'Custom ACME Directory URL', value: 'custom' }],
  });
  if (envChoice === 'custom') {
    return input({ message: 'Enter custom ACME directory URL:' });
  }
  return envChoice;
}

/** Return a human-friendly provider/environment name for a given directory URL. */
export function friendlyDirectoryName(url: string): string | undefined {
  for (const [, providerData] of Object.entries(provider)) {
    for (const [, envData] of Object.entries(providerData as AcmeProvider)) {
      if ((envData as AcmeDirectoryEntry).directoryUrl === url)
        return (envData as AcmeDirectoryEntry).name;
    }
  }
  return undefined;
}
