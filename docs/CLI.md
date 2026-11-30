# ACME Love CLI

CLI tool for obtaining SSL certificates through the ACME protocol (Let's Encrypt and other CAs).

## Installation

### Install from npm

```bash
npm install -g acme-love
```

After installation, the `acme-love` command will be available globally.

### Local installation and usage

```bash
# Install in project
npm install acme-love

# Use through npx
npx acme-love --help
```

### Install from source code

```bash
git clone https://github.com/thebitrock/acme-love.git
cd acme-love
npm install
npm run build

# Global installation
npm link

# Now acme-love command is available globally
acme-love --help
```

## Quick Start

### Option 1: Interactive Mode (Recommended)

The easiest way to get started:

```bash
acme-love interactive
# or short form
acme-love i

# With pre-selected environment
acme-love interactive --staging # For testing
acme-love interactive --production # For real certificates
```

### Option 2: Direct Commands

```bash
# Get a staging certificate (recommended first)
acme-love cert -d acme-love.com -e admin@acme-love.com --staging

# Get a production certificate
acme-love cert -d acme-love.com -e admin@acme-love.com --production

# Create account key
acme-love create-account-key -o ./my-account.json
```

### Option 3: Development Usage

For development and testing, you have convenient wrapper options:

```bash
# NPM Scripts
npm run cli -- --help # Show help
npm run cli -- interactive # Interactive mode
npm run cli -- interactive --staging # Interactive with staging
```

## Commands Reference

### 1. Help

```bash
acme-love --help
acme-love <command> --help
```

### 2. Create Account Key

```bash
# Create ./certificates/account-key.json, where cert, renew and revoke look by default
acme-love create-account-key

# Specify file path and algorithm
acme-love create-account-key -o ./my-account.json --algo ec-p384
```

**Options:**

- `-o, --output <path>` - Output path for account key (default: `./certificates/account-key.json`)
- `--algo <algo>` - Key algorithm: `ec-p256`, `ec-p384`, `ec-p521`, `rsa-2048`, `rsa-3072`, `rsa-4096` (default: `ec-p256`)

### 3. Certificate Command

```bash
# Interactive mode (recommended for beginners)
acme-love cert

# With command line parameters
acme-love cert -d acme-love.com -e admin@acme-love.com --staging

# Production mode (careful! there are rate limits)
acme-love cert -d acme-love.com -e admin@acme-love.com --production

# Custom ACME directory
acme-love cert -d acme-love.com -e admin@acme-love.com --directory https://acme.example.com/directory
```

**Options:**

| Parameter                 | Description                                                                           | Example                                  |
| ------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `-d, --domain <name>`     | Domain name; repeat or comma-separate for one certificate with several names          | `-d acme-love.com,*.acme-love.com`       |
| `-e, --email <email>`     | Contact for a new account (optional; not needed once the account exists)              | `-e admin@acme-love.com`                 |
| `--staging`               | Staging of `--provider` (Let's Encrypt without it)                                    | `--staging`                              |
| `--production`            | Production of `--provider` (Let's Encrypt without it)                                 | `--production`                           |
| `--directory <url>`       | Custom ACME directory                                                                 | `--directory https://acme.ca.com/dir`    |
| `--provider <name>`       | Preset CA: `letsencrypt`, `google`, `zerossl`                                         | `--provider google`                      |
| `--env <env>`             | Preset environment: `staging` or `production` (default)                               | `--env staging`                          |
| `-o, --output <path>`     | Output directory for certificates                                                     | `-o ./certs`                             |
| `--cert-file <path>`      | Certificate file instead of `<output>/<domain>.crt`                                   | `--cert-file /etc/ssl/site.pem`          |
| `--key-file <path>`       | Private key file instead of `<output>/<domain>.key`                                   | `--key-file /etc/ssl/site.key`           |
| `--account-key <path>`    | Path to account key                                                                   | `--account-key ./account.json`           |
| `--challenge <type>`      | Challenge type: `dns-01` or `http-01`                                                 | `--challenge dns-01`                     |
| `--account-algo <algo>`   | Account key algorithm                                                                 | `--account-algo ec-p256`                 |
| `--cert-algo <algo>`      | Certificate key algorithm                                                             | `--cert-algo ec-p384`                    |
| `--eab-kid <kid>`         | External Account Binding key identifier (default `$ACME_EAB_KID`)                     | `--eab-kid your-kid`                     |
| `--eab-hmac-key <key>`    | EAB HMAC key, base64url (default `$ACME_EAB_HMAC_KEY`; keeps it out of `ps`)          | `--eab-hmac-key your-key`                |
| `--profile <name>`        | Certificate profile from the CA's directory; interactive mode offers a choice         | `--profile shortlived`                   |
| `--dns-hook <cmd>`        | Command that publishes the DNS-01 TXT record instead of prompting                     | `--dns-hook ./dns-add.sh`                |
| `--http-webroot <dir>`    | Write HTTP-01 files to `<dir>/.well-known/acme-challenge/` and remove them afterwards | `--http-webroot /var/www/html`           |
| `--cleanup-hook <cmd>`    | Command that removes a challenge after validation                                     | `--cleanup-hook ./dns-del.sh`            |
| `--deploy-hook <cmd>`     | Command run once after a new certificate and key were written                         | `--deploy-hook 'systemctl reload nginx'` |
| `--dns-timeout <seconds>` | How long to wait for the TXT record on the authoritative servers (default 120)        | `--dns-timeout 600`                      |
| `--no-precheck`           | Answer the challenge right after the hook or webroot write, without the local check   | `--no-precheck`                          |
| `-y, --yes`               | Never prompt. A missing `--domain` or directory flag is an error (exit 2).            | `--yes`                                  |
| `--json`                  | Print one JSON object on stdout; implies `--yes`, logs go to stderr                   | `--json`                                 |

**Output files.** The files are named after the first domain: `<name>.crt` and `<name>.key`. A wildcard name `*.example.com` gives `_wildcard.example.com.crt`. The key file is created with mode `0600`.

**Non-interactive runs (cron, CI).** The hooks receive these environment variables:

- `ACME_RECORD_NAME`: for DNS-01, the TXT record name, for example `_acme-challenge.example.com`. For HTTP-01, the URL.
- `ACME_RECORD_VALUE`: the TXT value or the file content.
- `ACME_DOMAIN`: the domain being validated.
- `ACME_TOKEN`: the HTTP-01 token. It is empty for DNS-01.

`--deploy-hook` runs once after `cert` or `renew` has written a new certificate and key, and never when `renew` finds nothing due. It gets `ACME_CERT_FILE`, `ACME_KEY_FILE` and `ACME_DOMAINS` (comma-separated). If it fails, the command exits with code 5; the new files stay in place.

The values are passed only in the environment, never inserted into the command line. Hooks run in the system shell: `sh` on Linux and macOS (`$ACME_RECORD_NAME`), `cmd.exe` on Windows (`%ACME_RECORD_NAME%`). After the hook runs, the CLI checks the authoritative DNS servers (DNS-01) or fetches the URL (HTTP-01) until the record or file is visible, then answers the challenge. When `_acme-challenge.<domain>` is a CNAME (for example delegated to acme-dns), the check follows it to the target's servers, as the CA does. Use `--dns-timeout` for slow DNS providers, and `--no-precheck` when the client cannot see what the CA sees (split-horizon DNS, a private CA).

```bash
acme-love cert --yes --production -e admin@example.com \
  -d example.com,*.example.com --challenge dns-01 \
  --dns-hook './dns.sh add "$ACME_RECORD_NAME" "$ACME_RECORD_VALUE"' \
  --cleanup-hook './dns.sh del "$ACME_RECORD_NAME" "$ACME_RECORD_VALUE"'

acme-love cert --yes --production -e admin@example.com \
  -d example.com,www.example.com --challenge http-01 --http-webroot /var/www/html
```

### 4. Renew, Revoke, Status

```bash
# Renew when due: the CA's ARI window (RFC 9773) decides; without ARI,
# renew when fewer than --days-before days are left (default 30).
acme-love renew --cert ./certificates/example.com.crt --production --yes \
  -e admin@example.com --challenge dns-01 --dns-hook ./dns-add.sh

# Revoke with the account that issued the certificate
acme-love revoke --cert ./certificates/example.com.crt --production --reason keyCompromise

# Names and expiry; add a directory flag to see the CA's renewal window
acme-love status --cert ./certificates/example.com.crt --production
```

- **`renew`** takes the same options as `cert`. By default it renews all the names (DNS and IP) of the existing certificate; pass `-d` to change them. The new certificate and key replace the `--cert` file and the `.key` file next to it (`site.crt` → `site.key`); `--cert-file` and `--key-file` override that. When the CA supports ARI, the new order has `replaces` set, and Let's Encrypt does not count such renewals against several rate limits. When renewal is not due yet, `renew` prints the reason and exits with code 0, so you can run it daily from cron.
- **`revoke`** reads the account key from `--account-key` (default: `<output>/account-key.json`). That key must be the account that issued the certificate. `--reason` accepts `0`–`5` or a name: `unspecified`, `keyCompromise`, `caCompromise`, `affiliationChanged`, `superseded`, `cessationOfOperation`.
- **`status`** shows the names, the issuer and the expiry date. It works offline. With `--staging`, `--production` or `--directory`, it also shows the CA's renewal window and whether renewal is due.

### Account

```bash
acme-love account show --production                  # account URL, status, contacts
acme-love account update --production -e ops@example.com
acme-love account update --production --clear-contact
acme-love account rollover --production --algo ec-p384
acme-love account deactivate --production --yes      # permanent
```

All four subcommands read the account key from `--account-key` (default `<output>/account-key.json`) and accept `--json`.

- **One key, several CAs.** The key file stores the account URL for each directory it was used with, so the same `account-key.json` works with `--staging` and `--production`. `cert` and `renew` register an account at a CA the file has no URL for; the other commands and `revoke` look it up there.
- **Missing account URL.** If the key file has no account URL for this CA, it is recovered from the key and saved into the file. If no account uses the key, the command exits with code 4.
- **`rollover`** writes the new key to `<file>.next` before it sends the key change. When the CA confirms the change, `<file>.next` replaces the key file. If the CA refuses, the old file stays and `<file>.next` is deleted.
- **`deactivate`** asks for confirmation unless you pass `--yes`.

`--staging` and `--production` pick the environment of `--provider` (`--provider google --staging` is Google's staging directory); without `--provider` they mean Let's Encrypt. `--directory` cannot be combined with the other directory flags, and `--staging` with `--production` or a different `--env` is an error (exit 2).

Without a directory flag (`--staging`, `--production`, `--directory`, `--provider`), every command shows a CA menu, but only in a terminal. Under `--yes`, `--json`, cron or CI (stdin is not a TTY) it exits with code 2 instead.

If the account key is lost, revoke with the certificate key instead: `acme-love revoke --cert site.crt --key-file site.key --production`.

### Scripting: JSON Output and Exit Codes

`cert`, `renew`, `revoke` and `status` accept `--json`. With `--json`, stdout holds exactly one JSON object and all progress output goes to stderr, including what hooks print. On success the object is `{"ok": true, ...}`. For `cert` it holds `domains`, `certificate`, `privateKey` and `notAfter`. On failure the object is `{"ok": false, "error": "...", "exitCode": N}`.

| Exit code | Meaning                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | Success, including `renew` when renewal is not due yet                                                                                                     |
| `1`       | Unexpected error                                                                                                                                           |
| `2`       | Invalid or missing command-line input (unknown option value such as `--cert-algo`), or a prompt answered with no                                           |
| `3`       | A challenge or authorization failed (DNS, HTTP, CAA, TLS checks). Only `cert` and `renew` use this code; for other commands these CA errors exit with `4`. |
| `4`       | The CA rejected a request (rate limit, bad CSR, account error)                                                                                             |
| `5`       | `cert` or `renew` wrote the new certificate and key, but `--deploy-hook` failed                                                                            |

```bash
acme-love status --cert ./certificates/example.com.crt --provider letsencrypt --json | jq .renewal.due
```

### 5. Interactive Mode

```bash
acme-love interactive
# or short form
acme-love i

# With environment pre-selection
acme-love interactive --staging
acme-love interactive --production
acme-love interactive --directory https://custom.acme.com/directory
```

## Challenge Types

### DNS-01 Challenge (Recommended)

```bash
acme-love cert --challenge dns-01 -d acme-love.com -e user@acme-love.com --staging
```

**Advantages:**

- Works with wildcard certificates (`*.acme-love.com`)
- No need for public web server
- More secure as no web server exposure required

**Requirements:**

- DNS provider access to add TXT records

**Process:**

1. CLI will show DNS TXT record to add:

```
Record Type: TXT
Record Name: _acme-challenge.acme-love.com
Record Value: AbCdEf123456...
```

2. Add this record to your domain's DNS
3. Wait for propagation (usually 5-15 minutes)
4. Confirm in CLI that record is added

### HTTP-01 Challenge

```bash
acme-love cert --challenge http-01 -d acme-love.com -e user@acme-love.com --staging
```

**Advantages:**

- Simple validation via HTTP file
- Automatic validation with built-in checker

**Requirements:**

- Domain must point to your web server
- Web server must serve files from `/.well-known/acme-challenge/`

## Cryptographic Algorithms

The CLI supports multiple cryptographic algorithms for both account and certificate keys:

### ECDSA (Elliptic Curve) - Recommended

- `ec-p256` - **Default**, fast and secure (equivalent to RSA 3072)
- `ec-p384` - Higher security (equivalent to RSA 7680)
- `ec-p521` - Maximum security (equivalent to RSA 15360)

### RSA

- `rsa-2048` - Minimum recommended RSA
- `rsa-3072` - Standard RSA
- `rsa-4096` - High security RSA

**Examples:**

```bash
# Use different algorithms for account and certificate
acme-love cert -d acme-love.com --account-algo ec-p384 --cert-algo rsa-4096

# Create account key with specific algorithm
acme-love create-account-key --algo ec-p521 -o high-security-account.json
```

## External Account Binding (EAB)

For commercial CAs that require EAB (like ZeroSSL, Google Trust Services):

```bash
acme-love cert \
 -d acme-love.com \
 -e admin@acme-love.com \
 --eab-kid "your-key-identifier" \
 --eab-hmac-key "your-base64url-hmac-key" \
 --directory https://acme.zerossl.com/v2/DV90
```

## Usage Examples

### Get Test Certificate

```bash
# 1. Create account key
acme-love create-account-key -o ./staging-account.json

# 2. Get test certificate
acme-love cert \
 -d test.acme-love.com \
 -e admin@acme-love.com \
 --staging \
 --account-key ./staging-account.json \
 -o ./certificates
```

### Get Production Certificate

** Warning:** Let's Encrypt has rate limits on production. Always test with staging first!

```bash
# 1. Create production account key
acme-love create-account-key -o ./production-account.json

# 2. Get production certificate
acme-love cert \
 -d acme-love.com \
 -e admin@acme-love.com \
 --production \
 --account-key ./production-account.json \
 -o ./certificates
```

### Working with Other CAs

```bash
# Google Trust Services
acme-love cert \
 -d acme-love.com \
 -e admin@acme-love.com \
 --directory https://dv.acme-v02.api.pki.goog/directory

# ZeroSSL (requires EAB)
acme-love cert \
 -d acme-love.com \
 -e admin@acme-love.com \
 --directory https://acme.zerossl.com/v2/DV90 \
 --eab-kid "your-kid" \
 --eab-hmac-key "your-hmac-key"
```

## Certificate Obtaining Process

1. **Create/load account**: CLI will create a new ACME account or load existing one
2. **Create order**: Create certificate order for specified domain
3. **Challenge**: CLI will present the appropriate challenge (DNS or HTTP)
4. **Validation**: Complete the challenge as instructed
5. **Verification**: ACME server will verify the challenge
6. **Generate CSR**: CLI will create Certificate Signing Request
7. **Get certificate**: CA will issue the certificate
8. **Save**: Certificate and private key are saved to the output directory

## File Structure

After successful certificate obtaining, these files are created:

```
certificates/
 acme-love.com.crt # SSL certificate
 acme-love.com.key # Private key
 account-key.json # ACME account key (if created automatically)
```

## Validation Helpers

### Check DNS Record Propagation

```bash
# Linux/macOS
nslookup -type=TXT _acme-challenge.acme-love.com

# Alternative with dig
dig TXT _acme-challenge.acme-love.com

# Online tools
# https://toolbox.googleapps.com/apps/dig/
# https://www.whatsmydns.net/
```

### Check HTTP Challenge

```bash
# Test if HTTP challenge file is accessible
curl -I http://acme-love.com/.well-known/acme-challenge/test-file
```

## Automation

### Script for Automatic Renewal

Run `renew` daily from cron or a systemd timer. It exits 0 and does nothing until the CA's renewal window (ARI) or `--days-before` says the certificate is due, and it writes the new certificate over `--cert`.

```bash
#!/bin/sh
# /etc/cron.daily/acme-love
set -e
acme-love renew --cert /etc/ssl/acme/example.com.crt --production --yes \
  --account-key /etc/ssl/acme/account-key.json \
  --challenge dns-01 --dns-hook /etc/ssl/acme/dns-add.sh --cleanup-hook /etc/ssl/acme/dns-del.sh \
  --json > /var/log/acme-love.json
systemctl reload nginx
```

With `--json`, `renewed` in the output tells whether a new certificate was written. [RECIPES.md](RECIPES.md) has a systemd timer, a loop over several certificates and worked DNS hooks.

### CI/CD Integration

```yaml
# .github/workflows/renew-cert.yml
name: Renew SSL Certificate

on:
  schedule:
    - cron: '0 3 * * *' # daily; renew decides whether anything is due
  workflow_dispatch:

jobs:
  renew:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Renew certificate
        run: |
          echo "$ACCOUNT_KEY" > account-key.json
          echo "$CERT" > site.crt
          npx acme-love renew --cert site.crt --production --yes \
            --account-key account-key.json \
            --challenge dns-01 --dns-hook ./dns-add.sh --json
        env:
          ACCOUNT_KEY: ${{ secrets.ACME_ACCOUNT_KEY }}
          CERT: ${{ secrets.SITE_CERT }}
```

## Debugging

### Enable Verbose Output

```bash
export DEBUG=acme-love:*
acme-love cert -d acme-love.com -e admin@acme-love.com --staging
```

### Common Issues and Solutions

1. **DNS record not found**

- Check that DNS record is added correctly and propagated
- Use online DNS checker tools
- Wait longer for propagation (up to 24 hours in some cases)

2. **Rate limits**

- Let's Encrypt has limits - use staging for testing
- Wait for rate limit reset (usually 1 hour for most limits)
- Consider using different CA if hitting limits frequently

3. **Invalid account**

- Account key is corrupted - create new one
- Check file permissions and format

4. **Domain validation failed**

- Make sure domain points to your server (for HTTP-01)
- Verify DNS record is correct (for DNS-01)
- Check firewall settings

5. **HTTP challenge file not accessible**

- Verify web server is running and accessible
- Check that `/.well-known/acme-challenge/` directory exists and is writable
- Verify no redirects from HTTP to HTTPS for challenge path

## Supported CAs

| CA            | Staging URL                                              | Production URL                                   |
| ------------- | -------------------------------------------------------- | ------------------------------------------------ |
| Let's Encrypt | `https://acme-staging-v02.api.letsencrypt.org/directory` | `https://acme-v02.api.letsencrypt.org/directory` |
| Google Trust  | `https://dv.acme-v02.test-api.pki.goog/directory`        | `https://dv.acme-v02.api.pki.goog/directory`     |
| ZeroSSL       | -                                                        | `https://acme.zerossl.com/v2/DV90`               |

## Security Best Practices

- Store account keys in secure location with proper file permissions
- Don't transfer private keys through unsecured channels
- Regularly update certificates before expiration
- Always test with staging environment first
- Backup account keys securely
- Use strong algorithms (default `ec-p256` is recommended)
- Monitor certificate expiration dates

## Performance Tips

- Use ECDSA algorithms (faster than RSA)
- Keep account keys for reuse (faster than creating new accounts)
- Cache DNS records locally during propagation checks
- Use HTTP-01 for faster validation when possible
- Monitor rate limits to avoid delays

## License

MIT License - see LICENSE file in repository.
