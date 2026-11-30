import { Command, Option } from 'commander';
import { getPackageInfo } from '../index.js';
import { exitCodeFor, handleError } from './utils/errors.js';
import { handleCertCommand } from './commands/cert.js';
import { handleCreateAccountKey } from './commands/create-account-key.js';
import { handleInteractiveMode } from './commands/interactive.js';
import {
  handleAccountDeactivate,
  handleAccountRollover,
  handleAccountShow,
  handleAccountUpdate,
} from './commands/account.js';
import {
  handleRenewCommand,
  handleRevokeCommand,
  handleStatusCommand,
} from './commands/lifecycle.js';

/** Directory selection, shared by every command that talks to a CA. */
function directoryOptions(cmd: Command): Command {
  return cmd
    .option('--staging', "Use Let's Encrypt staging environment")
    .option('--production', "Use Let's Encrypt production environment")
    .option('--directory <url>', 'Custom ACME directory URL')
    .option('--provider <name>', 'Preset CA: letsencrypt, google, zerossl')
    .option('--env <env>', 'Preset environment: staging or production (default production)');
}

/** Commander collector for a repeatable option. */
const collect = (value: string, previous: string[] = []): string[] => [...previous, value];

/** Issuance options, shared by `cert` and `renew`. */
function issuanceOptions(cmd: Command): Command {
  return directoryOptions(
    cmd
      .option(
        '-d, --domain <name>',
        'Domain name; repeat or comma-separate for several (e.g. -d example.com,*.example.com)',
        collect,
      )
      .option('-e, --email <email>', 'Email for ACME account registration'),
  )
    .option('-o, --output <path>', 'Output directory for certificates', './certificates')
    .option('--cert-file <path>', 'Certificate file (default <output>/<domain>.crt)')
    .option('--key-file <path>', 'Private key file (default <output>/<domain>.key)')
    .option('--account-key <path>', 'Path to account private key')
    .option('--challenge <type>', 'Challenge type: dns-01 or http-01', 'dns-01')
    .option('--account-algo <algo>', 'Account key algorithm', 'ec-p256')
    .option('--cert-algo <algo>', 'Certificate key algorithm', 'ec-p256')
    .option('--eab-kid <kid>', 'External Account Binding key identifier (or ACME_EAB_KID)')
    .option(
      '--eab-hmac-key <key>',
      'External Account Binding HMAC key, base64url (or ACME_EAB_HMAC_KEY)',
    )
    .option('--profile <name>', "Certificate profile from the CA's directory (e.g. shortlived)")
    .option('--dns-hook <cmd>', 'Command that publishes the DNS-01 TXT record (no prompt)')
    .option('--http-webroot <dir>', 'Write HTTP-01 files under <dir>/.well-known/acme-challenge/')
    .option('--cleanup-hook <cmd>', 'Command that removes a challenge after validation')
    .option(
      '--dns-timeout <seconds>',
      'How long to wait for the TXT record to appear (default 120)',
    )
    .option('--no-precheck', 'Answer the challenge without checking the record or file locally')
    .option(
      '--deploy-hook <cmd>',
      'Command run after a new certificate was written (ACME_CERT_FILE, ACME_KEY_FILE, ACME_DOMAINS)',
    )
    .option('-y, --yes', 'Non-interactive: never prompt (for cron and CI)');
}

const JSON_HELP = 'Print one JSON object on stdout (implies --yes; logs go to stderr)';

/**
 * Run a command action: with --json, human output goes to stderr and the result
 * (or the error) is one JSON object on stdout. Exit codes come from exitCodeFor().
 */
async function run(
  json: boolean | undefined,
  action: () => Promise<object>,
  issuance = false,
): Promise<void> {
  const log = console.log;
  if (json) console.log = console.error;
  try {
    const result = await action();
    console.log = log;
    if (json) log(JSON.stringify({ ok: true, ...result }));
  } catch (e) {
    console.log = log;
    const code = exitCodeFor(e, issuance);
    if (json) {
      const message = e instanceof Error ? e.message : String(e);
      log(JSON.stringify({ ok: false, error: message, exitCode: code }));
    } else {
      handleError(e);
    }
    if (process.env.ACME_CLI_TEST) return; // allow tests to assert without exiting
    process.exit(code);
  }
}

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

  issuanceOptions(program.command('cert').description('Obtain SSL certificate using ACME protocol'))
    // Never implemented; kept hidden so existing scripts do not break (#115).
    .addOption(new Option('--force').hideHelp())
    .option('--json', JSON_HELP)
    .action((opts) =>
      run(opts.json, () => handleCertCommand({ ...opts, yes: opts.yes || opts.json }), true),
    );

  issuanceOptions(
    program
      .command('renew')
      .description('Renew a certificate when the CA (ARI) or --days-before says it is due')
      .requiredOption('--cert <file>', 'Certificate to renew (PEM)')
      .option('--days-before <n>', 'Without renewal info: renew when fewer days are left', '30'),
  )
    .option('--json', JSON_HELP)
    .action((opts) =>
      run(
        opts.json,
        () =>
          handleRenewCommand({
            ...opts,
            daysBefore: Number(opts.daysBefore),
            yes: opts.yes || opts.json,
          }),
        true,
      ),
    );

  directoryOptions(
    program
      .command('revoke')
      .description('Revoke a certificate with the account that issued it')
      .requiredOption('--cert <file>', 'Certificate to revoke (PEM)')
      .option('--reason <code>', 'RFC 5280 reason: 0-5 or a name such as keyCompromise, superseded')
      .option('--account-key <path>', 'Account key file (default <output>/account-key.json)')
      .option('-o, --output <path>', 'Directory of the default account key', './certificates')
      .option('--key-file <path>', 'Sign with the certificate key instead (account key lost)'),
  )
    .option('--json', JSON_HELP)
    .action((opts) => run(opts.json, () => handleRevokeCommand(opts)));

  const account = program
    .command('account')
    .description('Show, update, roll over or deactivate the ACME account');
  const accountCommand = (name: string, description: string): Command =>
    directoryOptions(account.command(name).description(description))
      .option('--account-key <path>', 'Account key file (default <output>/account-key.json)')
      .option('-o, --output <path>', 'Directory of the default account key', './certificates')
      .option('--json', JSON_HELP);

  accountCommand('show', 'Show the account (finds the account URL from the key if needed)').action(
    (opts) => run(opts.json, () => handleAccountShow(opts)),
  );
  accountCommand('update', 'Replace the contact addresses')
    .option('-e, --email <email>', 'Contact address; repeat or comma-separate', collect)
    .option('--clear-contact', 'Remove every contact address')
    .action((opts) => run(opts.json, () => handleAccountUpdate(opts)));
  accountCommand('rollover', 'Replace the account key with a new one')
    .option('--algo <algo>', 'Algorithm of the new key', 'ec-p256')
    .action((opts) => run(opts.json, () => handleAccountRollover(opts)));
  accountCommand('deactivate', 'Deactivate the account permanently')
    .option('-y, --yes', 'Do not ask for confirmation')
    .action((opts) => run(opts.json, () => handleAccountDeactivate(opts)));

  directoryOptions(
    program
      .command('status')
      .description('Show names and expiry; with a directory, the renewal window')
      .requiredOption('--cert <file>', 'Certificate (PEM)'),
  )
    .option('--json', JSON_HELP)
    .action((opts) => run(opts.json, () => handleStatusCommand(opts)));

  program
    .command('create-account-key')
    .description('Create new ACME account private key')
    .option('-o, --output <path>', 'Output path for account key', './account-key.json')
    .option('--algo <algo>', 'Key algorithm', 'ec-p256')
    .action((opts) =>
      run(false, async () => {
        await handleCreateAccountKey({ output: opts.output, algo: opts.algo });
        return {};
      }),
    );

  program
    .command('interactive')
    .alias('i')
    .description('Interactive mode for certificate management')
    .option('--staging', "Use Let's Encrypt staging environment")
    .option('--production', "Use Let's Encrypt production environment")
    .option('--directory <url>', 'Custom ACME directory URL')
    .action((opts) =>
      run(false, async () => {
        await handleInteractiveMode({
          staging: opts.staging,
          production: opts.production,
          directory: opts.directory,
        });
        return {};
      }),
    );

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
