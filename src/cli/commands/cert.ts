import { confirm, input, select } from '@inquirer/prompts';
import { X509Certificate } from 'crypto';
import { existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import {
  AcmeClient,
  AcmeAccount,
  ChallengeError,
  generateKeyPair,
  resolveAndValidateAcmeTxtAuthoritative,
  type AcmeCertificateAlgorithm,
  type AccountKeys,
  type ObtainCertificateChallenge,
} from '../../index.js';
import { createSpinner, heading, kv, paint, symbols, render } from '../logger.js';
import { parseAlgorithm, selectAdvancedOptions } from '../utils/algorithms.js';
import { resolveDirectoryUrl } from '../utils/directories.js';
import { UsageError } from '../utils/errors.js';
import { certificateFilePaths, parseDomains, writeFilesAtomic } from '../utils/output.js';
import {
  hookEnv,
  removeWebrootFile,
  runDeployHook,
  runHook,
  writeWebrootFile,
} from '../utils/hooks.js';
import {
  accountKeyAlgorithm,
  loadAccountKey,
  saveAccountKey,
  saveAccountKid,
} from '../utils/account-key.js';

/** Flags and options accepted by the certificate issuance command. */
export interface CertCommandOptions {
  /** One or more names; values may be comma-separated */
  domain?: string | string[];
  email?: string;
  staging?: boolean;
  production?: boolean;
  directory?: string;
  output?: string;
  accountKey?: string;
  challenge?: string;
  accountAlgo?: string;
  certAlgo?: string;
  eabKid?: string;
  eabHmacKey?: string;
  force?: boolean;
  /** Certificate profile from the CA's directory (`meta.profiles`) */
  profile?: string;
  /** Set by interactive mode: ask for a profile when the CA offers any */
  interactive?: boolean;
  /** Shell command that publishes the DNS-01 TXT record (env: ACME_RECORD_NAME, ...) */
  dnsHook?: string;
  /** Directory served at http://<domain>/; HTTP-01 files are written below it */
  httpWebroot?: string;
  /** Shell command that removes a published challenge (same env as the hooks) */
  cleanupHook?: string;
  /** Command run once after a new certificate was written (reload a server) */
  deployHook?: string;
  /** Non-interactive: never prompt; missing required values are an error */
  yes?: boolean;
  /** --dns-timeout: seconds to wait for the TXT record (default 120) */
  dnsTimeout?: string;
  /** false with --no-precheck: answer without the local DNS/HTTP check */
  precheck?: boolean;
  /** ARI identifier of the certificate being renewed (set by `renew`) */
  replaces?: string;
  /** Preset directory: letsencrypt, google, zerossl (with `env`) */
  provider?: string;
  /** Preset environment: staging or production */
  env?: string;
  /** Write the certificate here instead of `<output>/<name>.crt` */
  certFile?: string;
  /** Write the private key here instead of `<output>/<name>.key` */
  keyFile?: string;
}

/** Result of a successful issuance, printed by `--json`. */
export interface CertResult {
  domains: string[];
  certificate: string;
  privateKey: string;
  notAfter: string;
}

/** Hook settings that replace the manual challenge prompts. */
interface ChallengeHooks {
  dnsHook?: string | undefined;
  httpWebroot?: string | undefined;
  cleanupHook?: string | undefined;
  yes?: boolean | undefined;
  /** Seconds to wait for the TXT record on the authoritative servers (default 120) */
  dnsTimeout?: string | number | undefined;
  /** false (--no-precheck): answer the challenge without checking the record or file */
  precheck?: boolean | undefined;
}

/** Seconds between local DNS/HTTP checks. */
const CHECK_INTERVAL_MS = 5_000;

/** Number of DNS checks for --dns-timeout (seconds, default 120). */
export function dnsCheckAttempts(dnsTimeout: string | number | undefined): number {
  const seconds = dnsTimeout === undefined ? 120 : Number(dnsTimeout);
  if (!Number.isInteger(seconds) || seconds < 1) {
    throw new UsageError(`--dns-timeout must be a whole number of seconds, got "${dnsTimeout}"`);
  }
  return Math.max(1, Math.ceil((seconds * 1000) / CHECK_INTERVAL_MS));
}

/** Let the user pick one of the CA's certificate profiles; undefined = CA default. */
export async function askProfile(client: AcmeClient): Promise<string | undefined> {
  const profiles = (await client.getDirectory()).meta?.profiles ?? {};
  const names = Object.keys(profiles);
  if (names.length === 0) return undefined;
  const choice = await select({
    message: 'Certificate profile:',
    choices: [
      { name: 'CA default', value: '' },
      ...names.map((name) => ({ name, value: name, description: profiles[name] ?? '' })),
    ],
  });
  return choice || undefined;
}

/** Prompt for a value, or fail in --yes mode where nothing may prompt. */
async function required(value: string | undefined, flag: string, message: string, yes?: boolean) {
  if (value) return value;
  if (yes) throw new UsageError(`${flag} is required with --yes`);
  return input({ message });
}

/**
 * EAB credentials from --eab-kid/--eab-hmac-key, else from ACME_EAB_KID and
 * ACME_EAB_HMAC_KEY, which keep the HMAC key out of `ps` and shell history.
 * Half a pair is a usage error rather than being ignored.
 */
export function externalAccountBinding(
  options: Pick<CertCommandOptions, 'eabKid' | 'eabHmacKey'>,
  env: NodeJS.ProcessEnv = process.env,
): { kid: string; hmacKey: string } | undefined {
  const kid = options.eabKid || env.ACME_EAB_KID;
  const hmacKey = options.eabHmacKey || env.ACME_EAB_HMAC_KEY;
  if (!kid && !hmacKey) return undefined;
  if (!kid || !hmacKey) {
    throw new UsageError(
      'External Account Binding needs both --eab-kid and --eab-hmac-key (or ACME_EAB_KID and ACME_EAB_HMAC_KEY)',
    );
  }
  return { kid, hmacKey };
}

/** Execute full certificate issuance flow for one certificate (one or more names). */
export async function handleCertCommand(options: CertCommandOptions): Promise<CertResult> {
  const given = parseDomains(options.domain);
  const domains =
    given.length > 0
      ? given
      : parseDomains(
          await required(undefined, '--domain', 'Domain name(s), comma-separated:', options.yes),
        );
  const domain = domains[0] as string;
  dnsCheckAttempts(options.dnsTimeout); // a bad value fails before any request
  const eab = externalAccountBinding(options);
  // Validated before any ACME request: the first name becomes the output file name.
  const defaults = certificateFilePaths(options.output || './certificates', domain);
  const certPath = options.certFile ?? defaults.certPath;
  const keyPath = options.keyFile ?? defaults.keyPath;

  let challengeType = options.challenge;
  if (!challengeType) {
    challengeType = await select({
      message: 'Select challenge type:',
      choices: [
        { name: 'DNS-01 (wildcard support)', value: 'dns-01' },
        { name: 'HTTP-01 (simple web server)', value: 'http-01' },
      ],
    });
  }

  // Algorithms
  let accountAlgo: AcmeCertificateAlgorithm,
    certAlgo: AcmeCertificateAlgorithm,
    separateAlgos: boolean;
  if (options.accountAlgo || options.certAlgo) {
    accountAlgo = parseAlgorithm(options.accountAlgo || 'ec-p256');
    certAlgo = parseAlgorithm(options.certAlgo || 'ec-p256');
    separateAlgos = options.accountAlgo !== options.certAlgo;
  } else if (options.yes) {
    accountAlgo = certAlgo = parseAlgorithm('ec-p256');
    separateAlgos = false;
  } else {
    const algoConfig = await selectAdvancedOptions();
    accountAlgo = algoConfig.accountAlgo;
    certAlgo = algoConfig.certAlgo;
    separateAlgos = algoConfig.separateAlgos;
  }

  if (options.force) {
    console.log(symbols.warn + ' --force has no effect and will be removed in 4.0');
  }

  const directoryUrl = await resolveDirectoryUrl(options);
  const outputDir = options.output || './certificates';
  const accountKeyPath = options.accountKey || join(outputDir, 'account-key.json');
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(dirname(certPath), { recursive: true });
  mkdirSync(dirname(keyPath), { recursive: true });
  mkdirSync(dirname(accountKeyPath), { recursive: true });

  heading('Configuration');
  kv(domains.length > 1 ? 'Domains' : 'Domain', domains.join(', '));
  if (options.email) kv('Email', options.email);
  kv('Challenge', challengeType);
  if (separateAlgos) {
    kv(
      'Account Algo',
      accountAlgo.kind === 'ec'
        ? `ECDSA ${accountAlgo.namedCurve}`
        : `RSA ${accountAlgo.modulusLength}`,
    );
    kv(
      'Cert Algo',
      certAlgo.kind === 'ec' ? `ECDSA ${certAlgo.namedCurve}` : `RSA ${certAlgo.modulusLength}`,
    );
  } else {
    kv(
      'Algorithm',
      accountAlgo.kind === 'ec'
        ? `ECDSA ${accountAlgo.namedCurve}`
        : `RSA ${accountAlgo.modulusLength}`,
    );
  }
  kv('Directory', directoryUrl);
  kv('Output Dir', outputDir);
  kv('Account Key', accountKeyPath);

  const client = new AcmeClient(directoryUrl, { nonce: { maxPool: 64 } });
  let accountKeys: AccountKeys;
  let kid: string | undefined;

  if (existsSync(accountKeyPath)) {
    console.log(symbols.info + ' Using existing account key');
    ({ keys: accountKeys, kid } = await loadAccountKey(accountKeyPath, directoryUrl));
  } else {
    console.log(symbols.info + ' Creating new ACME account...');
    const keyPair = await generateKeyPair(accountKeyAlgorithm(accountAlgo));
    if (!keyPair.privateKey || !keyPair.publicKey) throw new Error('Key generation failed');
    accountKeys = { privateKey: keyPair.privateKey, publicKey: keyPair.publicKey };
    await saveAccountKey(accountKeyPath, accountKeys);
  }

  const acct = new AcmeAccount(client, accountKeys, {
    ...(kid && { kid }),
    nonce: { maxPool: 64 },
    ...(eab && { externalAccountBinding: eab }),
  });

  if (eab) {
    console.log(symbols.info + ' Using External Account Binding');
  }
  // Register account if needed
  if (!kid) {
    // Only a new account needs a contact, and it is optional (RFC 8555 §7.3); with
    // --yes and no --email the account is registered without one.
    const email =
      options.email ??
      (options.yes
        ? undefined
        : (await input({ message: 'Contact email for the new ACME account (optional):' })) ||
          undefined);
    const registered = await acct.register({
      ...(email && { contact: [`mailto:${email}`] }),
      termsOfServiceAgreed: true,
    });
    kid = registered.accountUrl;
    // Persist right away so a failed issuance does not lose the account.
    saveAccountKid(accountKeyPath, kid, directoryUrl);
    console.log(symbols.success + ' Account registered');
  } else {
    console.log(symbols.success + ' Account ready');
  }

  const profile = options.profile ?? (options.interactive ? await askProfile(client) : undefined);
  const spin = createSpinner().start('Issuing certificate');
  let certificate: string;
  let privateKey: string;
  try {
    ({ certificate, privateKey } = await acct.obtainCertificate({
      identifiers: domains,
      challenge: challengeFor(challengeType as string, spin, options),
      key: certAlgo,
      ...(profile && { profile }),
      ...(options.replaces !== undefined && { replaces: options.replaces }),
    }));
  } catch (e) {
    spin.fail('Certificate issuance failed');
    throw e;
  }
  spin.succeed('Certificate issued');

  // Both or neither: a renewal never leaves a certificate that does not match its key
  writeFilesAtomic([
    { path: keyPath, data: privateKey, mode: 0o600 },
    { path: certPath, data: certificate },
  ]);

  heading('Success');
  kv('Certificate', certPath);
  kv('Private Key', keyPath);
  if (options.deployHook) {
    await runDeployHook(options.deployHook, { certFile: certPath, keyFile: keyPath, domains });
  }
  return {
    domains,
    certificate: certPath,
    privateKey: keyPath,
    notAfter: new Date(new X509Certificate(certificate).validTo).toISOString(),
  };
}

type Spinner = ReturnType<typeof createSpinner>;

/** Challenge callbacks for the chosen type. */
export function challengeFor(
  challengeType: string,
  spin: Spinner,
  hooks: ChallengeHooks,
): ObtainCertificateChallenge {
  const base =
    challengeType === 'dns-01'
      ? dnsChallenge(spin, hooks)
      : challengeType === 'http-01'
        ? httpChallenge(spin, hooks)
        : undefined;
  if (!base) throw new UsageError(`Unsupported challenge type: ${challengeType}`);
  const { httpWebroot, cleanupHook } = hooks;
  // --no-precheck: split-horizon DNS or a private CA cannot be checked from here
  const checked = hooks.precheck === false ? { ...base, waitFor: async () => {} } : base;
  if (!cleanupHook && !(challengeType === 'http-01' && httpWebroot)) return checked;
  return {
    ...checked,
    cleanup: async (prep) => {
      if (challengeType === 'http-01' && httpWebroot) await removeWebrootFile(httpWebroot, prep);
      if (cleanupHook) await runHook(cleanupHook, hookEnv(prep), challengeType);
    },
  };
}

/** Manual DNS-01: the user adds the TXT record; propagation is polled. */
function dnsChallenge(spin: Spinner, hooks: ChallengeHooks): ObtainCertificateChallenge {
  return {
    type: 'dns-01',
    waitFor: async (prep) => {
      heading('DNS TXT Record');
      kv('Name', prep.target);
      kv('Value (expected)', prep.value);
      const maxAttempts = dnsCheckAttempts(hooks.dnsTimeout);
      const delayMs = CHECK_INTERVAL_MS;
      const started = Date.now();
      let ok = false;
      let firstMetaPrinted = false;
      let lastValues: string[] = [];
      let lastReasons: string[] | undefined;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const attemptLabel = `Attempt ${attempt}/${maxAttempts}`;
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        spin.start(`Verifying DNS (${attemptLabel}, ${elapsed}s elapsed)`);
        try {
          const result = await resolveAndValidateAcmeTxtAuthoritative(prep.target, prep.value);
          lastValues = result.allValues;
          lastReasons = result.reasons;
          // Print zone / NS info once (even if failing)
          if (!firstMetaPrinted) {
            heading('Authoritative DNS');
            if (result.zone) kv('Zone', result.zone);
            if (result.nsHosts?.length) kv('NS Hosts', result.nsHosts.join(', '));
            if (result.nsIPs?.length) kv('NS IPs', result.nsIPs.join(', '));
            firstMetaPrinted = true;
          }
          if (result.ok) {
            const totalElapsed = ((Date.now() - started) / 1000).toFixed(1);
            spin.succeed(`DNS record verified in ${totalElapsed}s`);
            ok = true;
            break;
          }

          // Not yet OK — show reasons (if any) succinctly
          if (result.reasons?.length) {
            result.reasons.slice(0, 3).forEach((r) => render.warn(r));
            if (result.reasons.length > 3) {
              render.dim(`(+${result.reasons.length - 3} more reason(s) suppressed this attempt)`);
            }
          } else {
            render.dim('TXT not propagated yet');
          }
        } catch (e) {
          render.error('Lookup error: ' + (e instanceof Error ? e.message : String(e)));
        }

        if (attempt < maxAttempts) {
          await new Promise((res) => setTimeout(res, delayMs));
        }
      }

      if (!ok) {
        spin.fail('DNS verification failed');
        // Provide diagnostics: elapsed time, last observed TXT values, reasons
        const elapsedTotal = ((Date.now() - started) / 1000).toFixed(1);
        heading('Diagnostics');
        kv('Elapsed', `${elapsedTotal}s`);
        if (lastValues.length) {
          kv('Observed TXT count', String(lastValues.length));
          render.line('  Values:');
          lastValues.slice(0, 10).forEach((v) => render.line('    - ' + paint('white', v)));
          if (lastValues.length > 10) {
            render.dim(`(+) ${lastValues.length - 10} more suppressed`);
          }
        } else {
          render.dim('No TXT values observed');
        }
        if (lastReasons?.length) {
          render.line('  Reasons (last attempt):');
          lastReasons.slice(0, 10).forEach((r) => render.line('    - ' + paint('yellow', r)));
          if (lastReasons.length > 10) {
            render.dim(`(+) ${lastReasons.length - 10} more reasons suppressed`);
          }
        }
        throw ChallengeError.preparationFailed('dns-01', `TXT record ${prep.target} not visible`);
      }
    },
    setDns: async (prep) => {
      if (hooks.dnsHook) {
        spin.start(`Publishing ${prep.target} via --dns-hook`);
        await runHook(hooks.dnsHook, hookEnv(prep), 'dns-01');
        return;
      }
      heading('Add DNS TXT Record');
      kv('Name', prep.target);
      kv('Value', prep.value);
      // Stop spinner so the prompt is visible
      try {
        spin.stop();
      } catch {
        // ignore spinner stop errors
      }
      process.stdout.write('\n');
      const proceed = await (async () => {
        // --yes: the record is published by other means; go straight to the DNS check
        if (hooks.yes) return true;
        // Fallback for non-interactive environments (e.g. CI or piped execution)
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
          console.log('Non-interactive terminal: auto-answering NO for propagation confirmation.');
          return false;
        }
        return confirm({
          message: paint('bold', 'Record added & propagated?'),
          default: true,
        });
      })();
      if (!proceed) {
        console.log('User indicated record not ready yet. Aborting.');
        throw new Error('Cancelled by user');
      }
      spin.start('Issuing certificate');
    },
  };
}

/** Manual HTTP-01: the user deploys the file; it is fetched until it matches. */
function httpChallenge(spin: Spinner, hooks: ChallengeHooks): ObtainCertificateChallenge {
  return {
    type: 'http-01',
    setHttp: async (prep) => {
      if (hooks.httpWebroot) {
        await writeWebrootFile(hooks.httpWebroot, prep);
        return;
      }
      console.log('\nHTTP Challenge:');
      console.log(`  URL: ${prep.target}`);
      console.log(`  Content: ${prep.value}`);
      spin.stop();
      const proceed =
        hooks.yes || (await confirm({ message: 'HTTP challenge file deployed?', default: false }));
      if (!proceed) throw new Error('Cancelled by user');
    },
    waitFor: async (prep) => {
      const { validateHttp01ChallengeByUrl } =
        await import('../../lib/challenges/http-validator.js');
      const maxAttempts = 12;
      const delayMs = CHECK_INTERVAL_MS;
      let ok = false;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        console.log(`Checking HTTP (${attempt}/${maxAttempts})...`);
        try {
          const result = await validateHttp01ChallengeByUrl(prep.target, prep.value, {
            timeoutMs: 4000,
            followRedirects: true,
          });
          if (result.ok) {
            spin.succeed('HTTP challenge verified');
            spin.start('Issuing certificate');
            ok = true;
            break;
          } else console.log('Not yet: ', result.reasons?.join('; '));
        } catch (e) {
          console.log('Error verifying HTTP:', e instanceof Error ? e.message : e);
        }
        if (attempt < maxAttempts) await new Promise((r) => setTimeout(r, delayMs));
      }
      if (!ok) {
        spin.fail('HTTP verification failed');
        throw ChallengeError.preparationFailed(
          'http-01',
          `${prep.target} did not serve the key authorization`,
        );
      }
    },
  };
}
