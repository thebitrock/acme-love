<div align="center">

# acme-love

ACME v2 client (RFC 8555) for Let's Encrypt
TypeScript-first · Node.js · CLI

[![NPM Version](https://img.shields.io/npm/v/acme-love.svg)](https://www.npmjs.com/package/acme-love)
[![NPM License](https://img.shields.io/npm/l/acme-love.svg)](https://github.com/thebitrock/acme-love/blob/main/LICENSE)
[![CI](https://github.com/thebitrock/acme-love/actions/workflows/ci-release.yml/badge.svg)](https://github.com/thebitrock/acme-love/actions/workflows/ci-release.yml)
[![codecov](https://codecov.io/gh/thebitrock/acme-love/graph/badge.svg)](https://codecov.io/gh/thebitrock/acme-love)

</div>

A Node.js / TypeScript ACME client for certificate automation with Let's Encrypt and other ACME-compliant CAs. Supports DNS-01, HTTP-01 and TLS-ALPN-01 validation, wildcard domains, IP address certificates, and External Account Binding (EAB).

<a id="table-of-contents"></a>

## Table of Contents

<!-- TOC-START -->

- [Key Features](#key-features)
- [Quick Start](#quick-start)
  - [CLI Installation & Usage](#cli-installation-usage)
  - [Interactive Mode (Easiest Way)](#interactive-mode-easiest-way)
  - [Command Line Mode](#command-line-mode)
- [Library Usage](#library-usage)
  - [Installation](#installation)
  - [One call](#one-call)
  - [Modern ACME Client](#modern-acme-client)
  - [Renewal](#renewal)
- [Supported ACME Providers](#supported-acme-providers)
- [Ecosystem](#ecosystem)
- [Documentation](#documentation)
- [Requirements](#requirements)
- [License](#license)
- [Contributing](#contributing)

<!-- TOC-END -->

<a id="key-features"></a>

## Key Features

| Feature                      | Description                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Powerful CLI**             | Interactive & non-interactive modes with polished prompts                                                       |
| **Multi-Environment**        | Staging, production & custom directory endpoints                                                                |
| **Challenge Support**        | DNS-01 (wildcard-friendly), HTTP-01, TLS-ALPN-01, DNS-PERSIST-01, and any other type through `solveChallenge()` |
| **Crypto Algorithms**        | ECDSA P-256 / P-384 / P-521 and RSA 2048 / 3072 / 4096                                                          |
| **External Account Binding** | EAB support (ZeroSSL, Google Trust Services, etc.)                                                              |
| **Resilient Error Handling** | RFC 8555 problem+json mapping, retry & maintenance detection                                                    |
| **Optimized Core**           | Nonce pooling, FS read minimization, undici HTTP client                                                         |
| **Multiple CAs**             | Presets: Let's Encrypt, Google, ZeroSSL + custom URLs                                                           |
| **Typed API**                | Strong TypeScript types for orders, accounts, directory metadata                                                |
| **Diagnostics**              | Namespaced debug logging (`DEBUG=acme-love:*`)                                                                  |
| **Tested**                   | Unit tests and full ACME flows against Pebble in CI                                                             |
| **Developer Friendly**       | CSR helpers, validation utilities, composable modules                                                           |

<a id="quick-start"></a>

## Quick Start

<a id="cli-installation-usage"></a>

### CLI Installation & Usage

> **Full CLI Documentation**: See [CLI.md](./docs/CLI.md) for complete usage guide, examples, and advanced features.

```bash
# Global installation (recommended)
npm install -g acme-love
acme-love --help

# Or use without installation
npx acme-love interactive --staging
```

<a id="interactive-mode-easiest-way"></a>

### Interactive Mode (Easiest Way)

```bash
# Start interactive mode with environment selection
acme-love interactive

# Or with pre-selected environment
acme-love interactive --staging # For testing
acme-love interactive --production # For real certificates
```

<a id="command-line-mode"></a>

### Command Line Mode

```bash
# Get a staging certificate (recommended first)
acme-love cert \
 --domain test.acme-love.com \
 --email admin@acme-love.com \
 --staging \
 --challenge dns-01

# Get a production certificate with custom algorithms
acme-love cert \
 --domain acme-love.com \
 --email admin@acme-love.com \
 --production \
 --challenge http-01 \
 --account-algo ec-p256 \
 --cert-algo rsa-4096

# Create an account key with specific algorithm
acme-love create-account-key \
 --algo ec-p384 \
 --output ./my-account-key.json

# Use External Account Binding for commercial CAs
acme-love cert \
 --domain acme-love.com \
 --email admin@acme-love.com \
 --directory https://acme.zerossl.com/v2/DV90 \
 --eab-kid "your-key-identifier" \
 --eab-hmac-key "your-base64url-hmac-key"
```

More commands and options: [docs/CLI.md](./docs/CLI.md).

<a id="library-usage"></a>

## Library Usage

<a id="installation"></a>

### Installation

```bash
npm install acme-love
```

### One call

```ts
import { AcmeClient, AcmeAccount, generateKeyPair, provider } from 'acme-love';

const client = new AcmeClient(provider.letsencrypt.staging);
const account = new AcmeAccount(
  client,
  await generateKeyPair({ kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' }),
);

const { certificate, privateKey } = await account.obtainCertificate({
  identifiers: ['acme-love.com', '*.acme-love.com'],
  challenge: { type: 'dns-01', setDns, waitFor, cleanup }, // your DNS provider calls
  register: { contact: 'admin@acme-love.com', termsOfServiceAgreed: true },
});
// certificate: PEM chain; privateKey: PKCS#8 PEM
```

The step-by-step flow below gives control over each request.

<a id="modern-acme-client"></a>

### Modern ACME Client

```ts
import { AcmeClient, AcmeAccount, provider, generateKeyPair, createAcmeCsr } from 'acme-love';

// 1. Create ACME client - using provider preset (recommended)
const client = new AcmeClient(provider.letsencrypt.staging, {
  nonce: { maxPool: 64 },
});

// Alternative: Create client with string URL
// const client = new AcmeClient(provider.letsencrypt.staging.directoryUrl, {
// nonce: { maxPool: 64 },
// });

// 2. Generate account keys (P-256 ECDSA recommended)
const algo = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const keyPair = await generateKeyPair(algo);
const accountKeys = {
  privateKey: keyPair.privateKey,
  publicKey: keyPair.publicKey,
};

// 3. Create account
const account = new AcmeAccount(client, accountKeys);

// 4. Register account
const registration = await account.register({
  contact: 'admin@acme-love.com', // string or array
  termsOfServiceAgreed: true,
});

// 5. Create order and solve challenges
const order = await account.createOrder(['acme-love.com']);

// DNS-01 challenge
const ready = await account.solveDns01(order, {
  setDns: async (preparation) => {
    console.log(`Create TXT record: ${preparation.target} = ${preparation.value}`);
    // Set DNS record via your DNS provider API
    await waitForUserConfirmation();
  },
  waitFor: async (preparation) => {
    // Validate DNS propagation
    console.log('Validating DNS...');
  },
});

// 6. Generate CSR and finalize
const { derBase64Url, keys: csrKeys } = await createAcmeCsr(['acme-love.com'], algo);
const finalized = await account.finalize(ready, derBase64Url);
const valid = await account.waitOrder(finalized, ['valid']);
const certificate = await account.downloadCertificate(valid);

console.log('Certificate obtained!', certificate);

// 7. Revoke certificate (optional)
import { REVOCATION_REASON } from 'acme-love';
await account.revokeCertificate(certificate); // no reason
await account.revokeCertificate(certificate, REVOCATION_REASON.KEY_COMPROMISE); // with reason
```

### Renewal

Let's Encrypt, Google Trust Services and ZeroSSL say when to renew through [ARI (RFC 9773)](https://datatracker.ietf.org/doc/html/rfc9773). Check periodically and renew with `replaces`; such renewals are exempt from several Let's Encrypt rate limits.

```ts
import { certificateId, shouldRenew } from 'acme-love';

const info = await client.getRenewalInfo(certificate); // suggestedWindow, retryAfter, explanationURL?
if (shouldRenew(info)) {
  const order = await account.createOrder(['acme-love.com'], {
    replaces: certificateId(certificate),
  });
  // solve, finalize and download as above
}
// check again after info.retryAfter
```

Everything else (polling options, EAB, existing accounts, revocation, renewal, CSR, validators): [docs/LIBRARY.md](./docs/LIBRARY.md).

<a id="supported-acme-providers"></a>

## Supported ACME Providers

Built-in directory presets for major Certificate Authorities:

```ts
import { provider } from 'acme-love';

// Let's Encrypt (No EAB required)
provider.letsencrypt.staging.directoryUrl;
provider.letsencrypt.production.directoryUrl;

// Google Trust Services (EAB required)
provider.google.staging.directoryUrl;
provider.google.production.directoryUrl;

// ZeroSSL (EAB required for new accounts)
provider.zerossl.production.directoryUrl;
```

**EAB Requirements by Provider:**

| Provider              | EAB Required | Notes                                   |
| --------------------- | ------------ | --------------------------------------- |
| Let's Encrypt         | No           | Free, automatic registration            |
| Google Trust Services | Required     | Commercial service, register for access |
| ZeroSSL               | Required     | Free tier available, EAB mandatory      |

Use `--eab-kid` and `--eab-hmac-key` CLI options or the `eab` parameter in `ensureRegistered()` for providers that require External Account Binding.

<a id="ecosystem"></a>

## Ecosystem

Official companion packages for automated DNS-01 challenge solving:

| Package                                                                    | Description                                                                   |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [acme-love-cloudflare](https://www.npmjs.com/package/acme-love-cloudflare) | Cloudflare DNS-01 solver — create and clean up TXT records via Cloudflare API |
| [acme-love-route53](https://www.npmjs.com/package/acme-love-route53)       | AWS Route 53 DNS-01 solver — automate TXT records via AWS SDK                 |
| [acme-love-spaceship](https://www.npmjs.com/package/acme-love-spaceship)   | Spaceship DNS-01 solver — create and clean up TXT records via Spaceship API   |

```typescript
import { createCloudflareDns01Solver } from 'acme-love-cloudflare';
// or
import { createRoute53Dns01Solver } from 'acme-love-route53';
// or
import { createSpaceshipDns01Solver } from 'acme-love-spaceship';

const solver = createCloudflareDns01Solver({ apiToken: process.env.CF_API_TOKEN! });
const ready = await account.solveDns01(order, solver);
```

<a id="documentation"></a>

## Documentation

| Guide                                        | Contents                                                             |
| -------------------------------------------- | -------------------------------------------------------------------- |
| [CLI](./docs/CLI.md)                         | Commands, challenge types, algorithms, automation                    |
| [Library guide](./docs/LIBRARY.md)           | Polling options, EAB, algorithms, existing accounts, revocation, CSR |
| [External Account Binding](./docs/EAB.md)    | ZeroSSL, Google Trust Services                                       |
| [Nonce manager](./docs/NONCE-MANAGER.md)     | Nonce pooling internals and tuning                                   |
| [Rate limits](./docs/RATE-LIMIT-GUIDE.md)    | CA rate limits and retry behaviour                                   |
| [Troubleshooting](./docs/TROUBLESHOOTING.md) | Common errors and fixes                                              |
| [Testing](./docs/TESTING.md)                 | Unit, Pebble and e2e tests                                           |
| [Migrating to 3.0](./docs/MIGRATION-3.0.md)  | Breaking changes from 2.x and what to change                         |
| [Migrating to 4.0](./docs/MIGRATION-4.0.md)  | Breaking changes from 3.x and what to change                         |
| [Examples](./examples/)                      | Runnable code                                                        |

<a id="requirements"></a>

## Requirements

- **Node.js ≥ 22.19** (built-in WebCrypto; undici 8 requires 22.19). Support for a Node.js line ends with its end of life; raising `engines.node` past an end-of-life line ships in a minor release, not a new major. Upgrading: [docs/MIGRATION-4.0.md](./docs/MIGRATION-4.0.md) (from 3.x), [docs/MIGRATION-3.0.md](./docs/MIGRATION-3.0.md) (from 2.x). Node 20 users: stay on acme-love 2.x, which gets security and critical fixes until 2027-05-31.
- **TypeScript ≥ 5** (for development)

<a id="license"></a>

## License

MIT — see [LICENSE](./LICENSE).

<a id="contributing"></a>

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). Bugs and feature requests: [GitHub issues](https://github.com/thebitrock/acme-love/issues).
