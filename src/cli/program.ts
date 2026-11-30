import { Command, Option } from 'commander';
import { getPackageInfo } from '../index.js';
import { handleError } from './utils/errors.js';
import { handleCertCommand } from './commands/cert.js';
import { handleCreateAccountKey } from './commands/create-account-key.js';
import { handleInteractiveMode } from './commands/interactive.js';
import {
  handleRenewCommand,
  handleRevokeCommand,
  handleStatusCommand,
} from './commands/lifecycle.js';

/** Build a Commander program instance for the acme-love CLI. */
export function createCli(): Command {
  const program = new Command();
  program
    .name('acme-love')
    .description('CLI for ACME certificate management')
    .version(getPackageInfo().version);

  // In test mode override default exit (help, errors) to throw instead of process.exit
  if (process.env.ACME_CLI_TEST) {
    program.exitOverride();
  }

  // Helper deciding whether to exit (skip during tests)
  function exitOnError() {
    if (process.env.ACME_CLI_TEST) return; // allow tests to assert thrown errors
    process.exit(1);
  }

  program
    .command('cert')
    .description('Obtain SSL certificate using ACME protocol')
    .option(
      '-d, --domain <name>',
      'Domain name; repeat or comma-separate for several (e.g. -d example.com,*.example.com)',
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option('-e, --email <email>', 'Email for ACME account registration')
    .option('--staging', "Use Let's Encrypt staging environment")
    .option('--production', "Use Let's Encrypt production environment")
    .option('--directory <url>', 'Custom ACME directory URL')
    .option('-o, --output <path>', 'Output directory for certificates', './certificates')
    .option('--account-key <path>', 'Path to account private key')
    // Never implemented; kept hidden so existing scripts do not break. Remove in 3.0.
    .addOption(new Option('--force').hideHelp())
    .option('--challenge <type>', 'Challenge type: dns-01 or http-01', 'dns-01')
    .option('--account-algo <algo>', 'Account key algorithm', 'ec-p256')
    .option('--cert-algo <algo>', 'Certificate key algorithm', 'ec-p256')
    .option('--eab-kid <kid>', 'External Account Binding key identifier')
    .option('--eab-hmac-key <key>', 'External Account Binding HMAC key (base64url)')
    .option('--profile <name>', "Certificate profile from the CA's directory (e.g. shortlived)")
    .option('--dns-hook <cmd>', 'Command that publishes the DNS-01 TXT record (no prompt)')
    .option('--http-webroot <dir>', 'Write HTTP-01 files under <dir>/.well-known/acme-challenge/')
    .option('--cleanup-hook <cmd>', 'Command that removes a challenge after validation')
    .option('-y, --yes', 'Non-interactive: never prompt (for cron and CI)')
    .action(async (opts) => {
      try {
        await handleCertCommand({
          domain: opts.domain,
          email: opts.email,
          staging: opts.staging,
          production: opts.production,
          directory: opts.directory,
          output: opts.output,
          accountKey: opts.accountKey,
          force: opts.force,
          challenge: opts.challenge,
          accountAlgo: opts.accountAlgo,
          certAlgo: opts.certAlgo,
          eabKid: opts.eabKid,
          eabHmacKey: opts.eabHmacKey,
          profile: opts.profile,
          dnsHook: opts.dnsHook,
          httpWebroot: opts.httpWebroot,
          cleanupHook: opts.cleanupHook,
          yes: opts.yes,
        });
      } catch (e) {
        handleError(e);
        exitOnError();
      }
    });

  program
    .command('renew')
    .description('Renew a certificate when the CA (ARI) or --days-before says it is due')
    .requiredOption('--cert <file>', 'Certificate to renew (PEM)')
    .option('--days-before <n>', 'Without renewal info: renew when fewer days are left', '30')
    .option(
      '-d, --domain <name>',
      'Domain name; repeat or comma-separate for several (e.g. -d example.com,*.example.com)',
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option('-e, --email <email>', 'Email for ACME account registration')
    .option('--staging', "Use Let's Encrypt staging environment")
    .option('--production', "Use Let's Encrypt production environment")
    .option('--directory <url>', 'Custom ACME directory URL')
    .option('-o, --output <path>', 'Output directory for certificates', './certificates')
    .option('--account-key <path>', 'Path to account private key')
    .option('--challenge <type>', 'Challenge type: dns-01 or http-01', 'dns-01')
    .option('--account-algo <algo>', 'Account key algorithm', 'ec-p256')
    .option('--cert-algo <algo>', 'Certificate key algorithm', 'ec-p256')
    .option('--eab-kid <kid>', 'External Account Binding key identifier')
    .option('--eab-hmac-key <key>', 'External Account Binding HMAC key (base64url)')
    .option('--profile <name>', "Certificate profile from the CA's directory (e.g. shortlived)")
    .option('--dns-hook <cmd>', 'Command that publishes the DNS-01 TXT record (no prompt)')
    .option('--http-webroot <dir>', 'Write HTTP-01 files under <dir>/.well-known/acme-challenge/')
    .option('--cleanup-hook <cmd>', 'Command that removes a challenge after validation')
    .option('-y, --yes', 'Non-interactive: never prompt (for cron and CI)')
    .action(async (opts) => {
      try {
        await handleRenewCommand({
          cert: opts.cert,
          daysBefore: Number(opts.daysBefore),
          domain: opts.domain,
          email: opts.email,
          staging: opts.staging,
          production: opts.production,
          directory: opts.directory,
          output: opts.output,
          accountKey: opts.accountKey,
          challenge: opts.challenge,
          accountAlgo: opts.accountAlgo,
          certAlgo: opts.certAlgo,
          eabKid: opts.eabKid,
          eabHmacKey: opts.eabHmacKey,
          profile: opts.profile,
          dnsHook: opts.dnsHook,
          httpWebroot: opts.httpWebroot,
          cleanupHook: opts.cleanupHook,
          yes: opts.yes,
        });
      } catch (e) {
        handleError(e);
        exitOnError();
      }
    });

  program
    .command('revoke')
    .description('Revoke a certificate with the account that issued it')
    .requiredOption('--cert <file>', 'Certificate to revoke (PEM)')
    .option('--reason <code>', 'RFC 5280 reason: 0-5 or a name such as keyCompromise, superseded')
    .option('--account-key <path>', 'Account key file (default <output>/account-key.json)')
    .option('-o, --output <path>', 'Directory of the default account key', './certificates')
    .option('--staging', "Use Let's Encrypt staging environment")
    .option('--production', "Use Let's Encrypt production environment")
    .option('--directory <url>', 'Custom ACME directory URL')
    .action(async (opts) => {
      try {
        await handleRevokeCommand(opts);
      } catch (e) {
        handleError(e);
        exitOnError();
      }
    });

  program
    .command('status')
    .description('Show names and expiry; with a directory, the renewal window')
    .requiredOption('--cert <file>', 'Certificate (PEM)')
    .option('--staging', "Use Let's Encrypt staging environment")
    .option('--production', "Use Let's Encrypt production environment")
    .option('--directory <url>', 'Custom ACME directory URL')
    .action(async (opts) => {
      try {
        await handleStatusCommand(opts);
      } catch (e) {
        handleError(e);
        exitOnError();
      }
    });

  program
    .command('create-account-key')
    .description('Create new ACME account private key')
    .option('-o, --output <path>', 'Output path for account key', './account-key.json')
    .option('--algo <algo>', 'Key algorithm', 'ec-p256')
    .action(async (opts) => {
      try {
        await handleCreateAccountKey({ output: opts.output, algo: opts.algo });
      } catch (e) {
        handleError(e);
        exitOnError();
      }
    });

  program
    .command('interactive')
    .alias('i')
    .description('Interactive mode for certificate management')
    .option('--staging', "Use Let's Encrypt staging environment")
    .option('--production', "Use Let's Encrypt production environment")
    .option('--directory <url>', 'Custom ACME directory URL')
    .action(async (opts) => {
      try {
        await handleInteractiveMode({
          staging: opts.staging,
          production: opts.production,
          directory: opts.directory,
        });
      } catch (e) {
        handleError(e);
        exitOnError();
      }
    });

  return program;
}

/** For tests: parse arguments and return the program (no automatic exit). */
export async function runCli(argv: string[]): Promise<Command> {
  const program = createCli();
  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (err: unknown) {
    const e = err as { code?: string };
    if (process.env.ACME_CLI_TEST && e?.code === 'commander.helpDisplayed') {
      // ignore help in tests
    } else if (process.env.ACME_CLI_TEST && e?.code === 'commander.version') {
      // ignore version output
    } else if (process.env.ACME_CLI_TEST && e?.code === 'commander.executeSubCommandAsync') {
      // allow async subcommand resolution
    } else if (process.env.ACME_CLI_TEST) {
      // rethrow other errors for assertion
      throw err;
    } else {
      throw err;
    }
  }
  return program;
}
