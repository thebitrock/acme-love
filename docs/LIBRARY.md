# Library guide

The [README](../README.md) shows a minimal issuance flow. This page covers the rest of the library API.

## Challenge and polling options

`solveDns01()` and `solveHttp01()` take these options besides `setDns` / `setHttp` and `waitFor` (types `SolveDns01Options`, `SolveHttp01Options`):

| Option        | Default     | Effect                                                                                                                                                                                                                                                                 |
| ------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cleanup`     | none        | `async (preparation) => {}`: remove the record or file. It is called for every published challenge once the order is ready or the solve failed. A failing cleanup is logged (`DEBUG=acme-love:challenge`) and does not hide the result.                                |
| `setAllFirst` | `false`     | Publish every challenge, then wait for each, then respond to each, so DNS propagation is waited for once. A wildcard and its base name share one `_acme-challenge` TXT name: with `true`, `setDns` must add a value, not replace the record.                           |
| `poll`        | 5 s / 5 min | `{ intervalMs, timeoutMs }` for polling the order afterwards.                                                                                                                                                                                                          |
| `signal`      | none        | `AbortSignal` to cancel the solve. It is checked before each authorization, aborts the challenge response and order poll requests in flight, and ends the waits between polls and rate-limit retries. The solve rejects with `signal.reason` and `cleanup` still runs. |

`waitOrder(order, statuses, { intervalMs, timeoutMs, signal })` takes the same polling options. Between polls the client uses the server's `Retry-After` (clamped to 1–60 s) when it sends one. A timeout throws `OrderError`.

```ts
const ready = await account.solveDns01(order, {
  setDns: (p) => dns.addTxt(p.target, p.value),
  waitFor: (p) => waitForTxt(p.target, p.value),
  cleanup: (p) => dns.removeTxt(p.target, p.value),
  setAllFirst: true,
  poll: { timeoutMs: 10 * 60_000 },
});
```

### TLS-ALPN-01

`solveTlsAlpn01()` answers TLS-ALPN-01 (RFC 8737). For each authorization it creates a self-signed validation certificate for the identifier. The certificate carries the critical acmeIdentifier extension, and `setTls` receives it as PEM in `preparation.additional.certificate` and `.privateKey`.

Serve this certificate on port 443 of `preparation.target` to TLS clients that offer ALPN `acme-tls/1`. Keep serving your normal certificate to everyone else. This is the only challenge type that validates an IP address on port 443. `obtainCertificate()` accepts `{ type: 'tls-alpn-01', setTls, waitFor }`.

```ts
const ready = await account.solveTlsAlpn01(order, {
  setTls: (p) =>
    tlsFrontend.addAcmeCert(p.target, p.additional.certificate, p.additional.privateKey),
  waitFor: async () => {},
  cleanup: (p) => tlsFrontend.removeAcmeCert(p.target),
});
```

`createTlsAlpn01Certificate(identifier, keyAuthorization)` builds the same certificate on its own.

### DNS-PERSIST-01

With dns-persist-01 you publish one TXT record that names the CA and your account. The record can stay in DNS: the CA accepts it again for later orders from the same account, so renewals need no DNS change. `solveDnsPersist01()` follows draft-ietf-acme-dns-persist-01, the version that [Google Trust Services serves in production](https://developers.google.com/public-key-infrastructure/updates/september2026-dns-persist-01) (since 2026-09-28) and Pebble serves for tests. Let's Encrypt does not offer dns-persist-01 yet.

```ts
const ready = await account.solveDnsPersist01(order, {
  setDns: async ({ target, value }) => {
    // target: _validation-persist.example.com
    // value:  ca.example; accounturi=https://ca.example/acct/123; policy=wildcard
    await dnsProvider.addTxt(target, value);
  },
  waitFor: async ({ target, value }) => waitForTxt(target, value),
  policy: 'wildcard', // also cover *.example.com and subdomains
  // persistUntil: new Date('2027-12-31'), // optional: the CA stops accepting the record after this
});
```

- **Record contents.** The issuer name is the first entry of the challenge's `issuer-domain-names`. The account URL is always the account's own URL. A challenge whose `accounturi` names another account, or whose issuer name is not a plain host name, is rejected before anything is published.
- **Wildcards.** `policy=wildcard` is added for a wildcard authorization even without the option. If an order has both `example.com` and `*.example.com`, pass `policy: 'wildcard'` so both authorizations publish the same value.
- **Cleanup.** Leave `cleanup` out to keep the record for renewals.
- **Draft-02 and later** use a hashed account URI and different challenge fields. No production CA serves them yet. When one does, they will need a separate method.

### Other challenge types

`solveChallenge(order, { challengeType, prepareChallenge, setChallenge, waitFor })` runs the same flow for any type, including one this library does not support yet:

1. It picks that challenge in each authorization.
2. It publishes what `prepareChallenge(authorization, keyAuthorization, challenge)` returns.
3. It waits, responds to the challenge and polls the order.

`dns-account-01` is still an IETF draft and is not built in. You can use it through `solveChallenge()`.

<a id="external-account-binding-eab-support"></a>

## External Account Binding (EAB) Support

For Certificate Authorities that require EAB (ZeroSSL, Google Trust Services), provide credentials during account creation:

```ts
const account = new AcmeAccount(client, accountKeys, {
  externalAccountBinding: {
    kid: 'your-key-identifier-from-ca',
    hmacKey: 'your-base64url-hmac-key-from-ca',
  },
});
```

**EAB-enabled CAs:** ZeroSSL (required), Google Trust Services (required).

For complete EAB setup including CLI usage and credential acquisition, see [docs/EAB.md](./EAB.md).

<a id="supported-cryptographic-algorithms"></a>

## Supported Cryptographic Algorithms

ACME Love supports multiple cryptographic algorithms for both account keys and certificate keys:

### ECDSA (Elliptic Curve Digital Signature Algorithm)

- **P-256** (recommended) - Fast, secure, widely supported
- **P-384** - Higher security, larger keys
- **P-521** - Maximum security, largest keys

```ts
// P-256 (recommended for most cases)
const p256Algo = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;

// P-384 for enhanced security
const p384Algo = { kind: 'ec', namedCurve: 'P-384', hash: 'SHA-384' } as const;

// P-521 for maximum security
const p521Algo = { kind: 'ec', namedCurve: 'P-521', hash: 'SHA-512' } as const;
```

### RSA (Rivest-Shamir-Adleman)

- **2048-bit** - Minimum supported, fast
- **3072-bit** - Enhanced security
- **4096-bit** - Maximum security, slower

```ts
// RSA 2048-bit (minimum)
const rsa2048Algo = { kind: 'rsa', modulusLength: 2048, hash: 'SHA-256' } as const;

// RSA 3072-bit (enhanced security)
const rsa3072Algo = { kind: 'rsa', modulusLength: 3072, hash: 'SHA-256' } as const;

// RSA 4096-bit (maximum security)
const rsa4096Algo = { kind: 'rsa', modulusLength: 4096, hash: 'SHA-384' } as const;
```

### Algorithm Selection Guidelines

- **P-256 ECDSA**: Default choice, excellent performance/security balance
- **P-384/P-521 ECDSA**: For compliance requirements or enhanced security
- **RSA 2048**: Legacy compatibility, larger certificate size
- **RSA 3072/4096**: High-security environments, significantly slower

**Important**: You can use different algorithms for account keys and certificate keys independently. Account keys are used for ACME protocol authentication, while certificate keys are embedded in the final TLS certificate.

**TypeScript Types**: The library exports `AcmeEcAlgorithm`, `AcmeRsaAlgorithm`, and their union `AcmeCertificateAlgorithm` for type-safe algorithm specification:

```ts
import type { AcmeEcAlgorithm, AcmeRsaAlgorithm, AcmeCertificateAlgorithm } from 'acme-love';

// Type-safe algorithm definitions
const ecAlgo: AcmeEcAlgorithm = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' };
const rsaAlgo: AcmeRsaAlgorithm = { kind: 'rsa', modulusLength: 2048, hash: 'SHA-256' };
const algo: AcmeCertificateAlgorithm = ecAlgo; // Union type
```

### Example: Different Algorithms for Account and Certificate

```ts
import { generateKeyPair, createAcmeCsr } from 'acme-love';

// Use P-256 for account keys (fast ACME protocol operations)
const accountAlgo = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const accountKeys = await generateKeyPair(accountAlgo);

// Use P-384 for certificate keys (enhanced security in final certificate)
const certAlgo = { kind: 'ec', namedCurve: 'P-384', hash: 'SHA-384' } as const;
const { derBase64Url, keys: certKeys } = await createAcmeCsr(['acme-love.com'], certAlgo);

// Or mix ECDSA and RSA
const accountAlgo = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const; // Fast ECDSA for account
const certAlgo = { kind: 'rsa', modulusLength: 4096, hash: 'SHA-256' } as const; // RSA for certificate compatibility
```

<a id="working-with-existing-accounts"></a>

## Branded values

Some values have branded string types, so they cannot be mixed up with other strings at compile time. They are still plain strings at runtime.

| Value                                  | Type              | Comes from                           |
| -------------------------------------- | ----------------- | ------------------------------------ |
| `register().accountUrl`, `account.kid` | `AccountUrl`      | `Location` header of newAccount      |
| CSR passed to `finalize()`             | `Base64UrlString` | `createAcmeCsr().derBase64Url`       |
| `downloadCertificate()` result         | `PemString`       | checked to contain a PEM certificate |
| `AcmeChallenge.token`                  | `ChallengeToken`  | the server's challenge object        |
| `AcmeClient.directoryUrl`              | `DirectoryUrl`    | constructor argument                 |

A CSR from another tool goes through `asBase64Url(csr)`. `register()` and `getAccount()` return an `AcmeAccountObject` (`status`, `contact`, `orders`, ...). `AcmeDirectory` has the optional `renewalInfo` (ARI, RFC 9773) and `meta.profiles` fields (see [Certificate Profiles](#certificate-profiles)).

## Working with Existing Accounts

When you already have a registered ACME account, you can reuse it by providing the `kid` (Key ID) to avoid creating duplicate registrations:

```ts
// First time: Register new account and save the registration details
const account = new AcmeAccount(client, accountKeys);
const registration = await account.register({
  contact: 'admin@acme-love.com',
  termsOfServiceAgreed: true,
});

// Save the account URL (kid) for future use
const accountUrl = registration.accountUrl;

// Save account information for reuse
const accountInfo = {
  accountUrl, // This is the kid
  privateKey: await crypto.subtle.exportKey('jwk', accountKeys.privateKey),
  publicKey: await crypto.subtle.exportKey('jwk', accountKeys.publicKey),
};
await fs.writeFile('account.json', JSON.stringify(accountInfo, null, 2));
```

```ts
// Later: Load existing account with kid
const savedAccount = JSON.parse(await fs.readFile('account.json', 'utf8'));
const accountKeys = {
  privateKey: await crypto.subtle.importKey(
    'jwk',
    savedAccount.privateKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  ),
  publicKey: await crypto.subtle.importKey(
    'jwk',
    savedAccount.publicKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  ),
};

// Create account with existing account URL (kid)
const account = new AcmeAccount(client, accountKeys, {
  kid: asAccountUrl(savedAccount.accountUrl), // stored string -> AccountUrl
});

// No need to call register() - account already exists
const order = await account.createOrder(['acme-love.com']);
```

If you have the key but not the account URL, `findAccount()` recovers the URL and does not create an account (RFC 8555 §7.3.1). If no account uses the key, it throws `AccountDoesNotExistError`.

```ts
const account = new AcmeAccount(client, accountKeys);
const { accountUrl } = await account.findAccount(); // also sets account.kid
```

## Account Management

| Method                                                    | What it does                                                                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `register({ termsOfServiceAgreed, contact? })`            | `contact` is optional. Let's Encrypt no longer stores contact addresses.                                                   |
| `findAccount()`                                           | Recovers the account URL for this key (§7.3.1).                                                                            |
| `updateAccount({ contact })`                              | Replaces the contact addresses. `[]` removes them all (§7.3.2).                                                            |
| `rolloverKey(newKeys)`                                    | Changes the account key (§7.3.5). After the server accepts the change, every request and key authorization uses `newKeys`. |
| `deactivate()`                                            | Deactivates the account permanently (§7.3.6). The CA rejects all later requests signed with this key.                      |
| `deactivateAuthorization(url)`                            | Deactivates an authorization, for example for a name you no longer control (§7.5.2).                                       |
| `revokeCertificateWithKey(pem, certificateKeys, reason?)` | Revokes a certificate with the certificate's own key instead of the account key (§7.6), for when the account key is lost.  |

**Key rollover.** Save the new key **before** you call `rolloverKey()`. The CA switches to the new key at once. If you lose the new key after the change succeeds, the old key no longer works and the account is lost.

```ts
const newKeys = await generateKeyPair({ kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' });
await saveKeys('account-key.next.json', newKeys); // your storage
await account.rolloverKey(newKeys);
await rename('account-key.next.json', 'account-key.json');
```

**Revocation with the certificate key.** The certificate key pair is, for example, the `keys` returned by `createAcmeCsr()`. The account object does not have to be registered.

## obtainCertificate

`account.obtainCertificate(options)` runs the whole flow in one call: register, create the order, solve the challenges, create a key and CSR, finalize, wait for `valid`, download.

| Option                | Description                                                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `identifiers`         | DNS names. The first one becomes the CN when it fits.                                                                                          |
| `challenge`           | `{ type: 'dns-01', setDns, waitFor, cleanup?, setAllFirst? }` or `{ type: 'http-01', setHttp, waitFor, cleanup?, setAllFirst? }`               |
| `key`                 | Algorithm of the certificate key. Default: ECDSA P-256.                                                                                        |
| `register`            | `{ contact, termsOfServiceAgreed: true }`. Used only when the account has no `kid`. Without it, an unregistered account throws `AccountError`. |
| `profile`, `replaces` | Passed to `createOrder` (see [Certificate Profiles](#certificate-profiles) and [ARI](#renewal-information-ari)).                               |
| `poll`                | Polling options for the order, after the challenges and after finalize.                                                                        |
| `signal`              | `AbortSignal` that cancels the solve and the order polls.                                                                                      |

Returns `{ certificate, privateKey, order }`:

- `certificate` is the PEM chain.
- `privateKey` is a PKCS#8 PEM. Write it with mode `0600`.
- `order` is the final order.

If you made your own key, `exportPrivateKeyPem(key)` gives you the same PEM format.

## Certificate Profiles

CAs list the certificate profiles they offer in the directory: `meta.profiles` maps each name to a URL that describes it. Let's Encrypt offers `classic`, `tlsserver` and `shortlived`, and Google Trust Services offers `minimal` and `standard`. Choose one when you create the order:

```ts
const { meta } = await client.getDirectory();
console.log(meta?.profiles); // { classic: 'https://…', shortlived: 'https://…' }

const order = await account.createOrder(['acme-love.com'], { profile: 'shortlived' });
order.profile; // the profile the server selected
```

- If you omit `profile`, the CA uses its default.
- If you request a name that is not in `meta.profiles`, `createOrder` throws `OrderError`. It does not send the request, and the error message lists the profiles the CA offers.
- If the server rejects the profile, the library throws `InvalidProfileError`.
- This follows draft-ietf-acme-profiles-03.

On the command line, use `--profile <name>`. Interactive mode asks you to choose a profile when the CA offers any.

## Order Identifiers and Validity

`createOrder()` and `obtainCertificate()` accept DNS names and IP addresses. `createOrder()` also accepts `{ type, value }` identifier objects, which it sends unchanged.

- **IP addresses (RFC 8738).** An IP literal becomes an `ip` identifier. IPv6 addresses are sent in RFC 5952 form, for example `2001:db8::1`. The CSR gets an IP SAN, and an IP address never becomes the CN. HTTP-01 URLs put IPv6 addresses in brackets. A CA validates an IP address only with HTTP-01 or TLS-ALPN-01, never with DNS-01. Let's Encrypt issues IP certificates only with the `shortlived` profile.
- **Domain names.** Names are lower-cased and converted to A-labels: `Bücher.example` becomes `xn--bcher-kva.example`. An invalid name throws `OrderError` before any request is sent.
- **Validity window.** `notBefore` and `notAfter` (a `Date` or an RFC 3339 string) request a validity window (RFC 8555 §7.4). Many CAs, Let's Encrypt among them, reject these fields. Use a profile instead.

```ts
const order = await account.createOrder(['192.0.2.10', 'Bücher.example'], {
  notAfter: new Date(Date.now() + 7 * 86_400_000),
});
```

**Your own CSR.** To finalize with a CSR made elsewhere (an HSM, openssl), convert it to base64url DER and pass it to `finalize()`. The CSR names must match the order identifiers.

```ts
import { asBase64Url, pemToBase64Url } from 'acme-love';

const finalized = await account.finalize(ready, asBase64Url(pemToBase64Url(csrPem)));
// from DER bytes: asBase64Url(derBuffer.toString('base64url'))
```

## Renewal Information (ARI)

[RFC 9773](https://datatracker.ietf.org/doc/html/rfc9773). Available when the CA's directory has `renewalInfo` (all live presets do).

| API                                        | What it does                                                                                                                                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client.getRenewalInfo(certPem)`           | Unauthenticated GET of `renewalInfo/<certificateId>`. Returns `{ suggestedWindow: { start, end }, explanationURL?, retryAfter }`. `retryAfter` is the server's `Retry-After`, limited to 1 minute .. 1 day, or 6 hours if none was sent. |
| `shouldRenew(info, now?, random?)`         | Picks a uniformly random instant in the window and returns `true` once it has passed. Store one `random` value per certificate to keep the instant stable between checks.                                                                |
| `certificateId(certPem)`                   | The ARI identifier `base64url(AKI).base64url(serial)`.                                                                                                                                                                                   |
| `account.createOrder(names, { replaces })` | Marks the order as the renewal of that certificate. The server echoes `order.replaces`.                                                                                                                                                  |

Errors:

- `RenewalInfoError`: the CA has no `renewalInfo`, the certificate has no Authority Key Identifier, or the response has no valid window. RFC 9773 treats an invalid window as no response: try again later.
- `AlreadyReplacedError` (HTTP 409): another order already replaces that certificate.

Show `explanationURL` to the operator when present: it usually explains an early window, for example before a revocation.

Stop checking once the certificate has expired or was replaced.

<a id="certificate-revocation"></a>

## Certificate Chains and Inspection

A CA can offer the same certificate with several chains. It names the alternates in `Link: rel="alternate"` headers (RFC 8555 §7.4.2).

```ts
// Every chain, the default first
const chains = await account.listChains(order);

// Pick a chain by the common name of its root issuer: the issuer of the chain's topmost certificate
const pem = await account.downloadCertificate(order, { preferredChain: 'ISRG Root X1' });
```

`preferredChain` behaves like certbot's option of the same name:

1. If the default chain matches, it is returned and no alternate is downloaded.
2. Otherwise the alternates are tried in order.
3. If no chain matches, the default chain is returned.

`obtainCertificate()` accepts the same `preferredChain` option.

`splitPemChain(pem)` splits a chain into its certificates, leaf first. `inspectCertificate(pem)` reads the first certificate in the PEM and returns:

| Field                     | Contents                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `subject`, `issuer`       | The distinguished names. A SAN-only certificate has an empty `subject`.                            |
| `issuerCommonName`        | The issuer's common name.                                                                          |
| `dnsNames`, `ipAddresses` | The names from the subjectAltName extension.                                                       |
| `serialNumber`            | The serial number.                                                                                 |
| `notBefore`, `notAfter`   | The validity period.                                                                               |
| `certificateId`           | The ARI certificate identifier. Present only when the certificate has an Authority Key Identifier. |

```ts
import { inspectCertificate, splitPemChain } from 'acme-love';

const [leaf, ...intermediates] = splitPemChain(pem);
const { dnsNames, notAfter, certificateId } = inspectCertificate(leaf);
```

## Certificate Revocation

Revoke a previously issued certificate per [RFC 8555 Section 7.6](https://datatracker.ietf.org/doc/html/rfc8555#section-7.6):

```ts
import { REVOCATION_REASON } from 'acme-love';

// Revoke without a reason
await account.revokeCertificate(certificatePem);

// Revoke with an RFC 5280 reason code
await account.revokeCertificate(certificatePem, REVOCATION_REASON.KEY_COMPROMISE);
```

Available reason codes (`REVOCATION_REASON`):

| Constant                 | Value | When to use                           |
| ------------------------ | ----- | ------------------------------------- |
| `UNSPECIFIED`            | 0     | No specific reason                    |
| `KEY_COMPROMISE`         | 1     | Private key was compromised           |
| `CA_COMPROMISE`          | 2     | CA private key was compromised        |
| `AFFILIATION_CHANGED`    | 3     | Certificate owner changed affiliation |
| `SUPERSEDED`             | 4     | Certificate replaced by a new one     |
| `CESSATION_OF_OPERATION` | 5     | Domain/service no longer in operation |

<a id="advanced-features"></a>

## Advanced Features

**Comprehensive Error Handling**

ACME Love provides detailed error types for precise error handling in your applications. All ACME-specific errors extend the base `AcmeError` class and follow RFC 8555 error specifications.

### ACME Protocol Errors

```ts
import {
  AcmeError,
  ServerMaintenanceError,
  RateLimitedError,
  BadNonceError,
  AccountDoesNotExistError,
  OrderNotReadyError,
  ExternalAccountRequiredError,
} from 'acme-love';

try {
  await account.createOrder(['acme-love.com']);
} catch (error) {
  // Server maintenance detection
  if (error instanceof ServerMaintenanceError) {
    console.log(' Service is under maintenance');
    console.log(' Check https://letsencrypt.status.io/');
    console.log(' Please try again later when the service is restored.');
    return;
  }

  // Rate limiting with automatic retry information
  if (error instanceof RateLimitedError) {
    const retrySeconds = error.getRetryAfterSeconds();
    console.log(` Rate limited. Retry in ${retrySeconds} seconds`);
    console.log(` Details: ${error.detail}`);

    // Wait and retry automatically
    if (retrySeconds && retrySeconds < 300) {
      // Max 5 minutes
      await new Promise((resolve) => setTimeout(resolve, retrySeconds * 1000));
      // Retry the operation...
    }
    return;
  }

  // Nonce issues (automatically handled by nonce manager)
  if (error instanceof BadNonceError) {
    console.log(' Invalid nonce - this should be handled automatically');
    // The NonceManager typically retries these automatically
  }

  // Account-related errors
  if (error instanceof AccountDoesNotExistError) {
    console.log(' Account does not exist - need to register first');
  }

  // Order state errors
  if (error instanceof OrderNotReadyError) {
    console.log(' Order not ready for finalization - complete challenges first');
  }

  // EAB requirement
  if (error instanceof ExternalAccountRequiredError) {
    console.log(' This CA requires External Account Binding (EAB)');
    console.log(' Use --eab-hmac-key option or provide EAB credentials');
  }

  // Generic ACME error with details
  if (error instanceof AcmeError) {
    console.log(` ACME Error: ${error.detail}`);
    console.log(` Type: ${error.type}`);
    console.log(` Status: ${error.status}`);

    // Handle subproblems for compound errors
    if (error.subproblems?.length) {
      console.log(' Subproblems:');
      error.subproblems.forEach((sub, i) => {
        console.log(` ${i + 1}. ${sub.detail} (${sub.type})`);
      });
    }
  }
}
```

### Complete Error Types Reference

**Account & Registration Errors:**

- `AccountDoesNotExistError` - Account doesn't exist, need to register
- `ExternalAccountRequiredError` - CA requires EAB for registration
- `InvalidContactError` - Invalid contact information (email format, etc.)
- `UnsupportedContactError` - Unsupported contact protocol scheme

**Authentication & Authorization Errors:**

- `BadNonceError` - Invalid anti-replay nonce (auto-retried by NonceManager)
- `BadPublicKeyError` - Unsupported public key algorithm
- `BadSignatureAlgorithmError` - Unsupported signature algorithm
- `UnauthorizedError` - Insufficient authorization for requested action
- `UserActionRequiredError` - Manual action required (visit instance URL)

**Certificate & CSR Errors:**

- `BadCSRError` - Invalid Certificate Signing Request
- `BadRevocationReasonError` - Invalid revocation reason provided
- `AlreadyRevokedError` - Certificate already revoked
- `OrderNotReadyError` - Order not ready for finalization
- `RejectedIdentifierError` - Server won't issue for this identifier

**Validation Errors:**

- `CAAError` - CAA DNS records forbid certificate issuance
- `ConnectionError` - Can't connect to validation target
- `DNSError` - DNS resolution problems during validation
- `IncorrectResponseError` - Challenge response doesn't match requirements
- `TLSError` - TLS issues during validation
- `UnsupportedIdentifierError` - Unsupported identifier type

**Server & Network Errors:**

- `ServerInternalError` - Internal server error (500)
- `ServerMaintenanceError` - Service under maintenance (503)
- `RateLimitedError` - ACME rate limit exceeded; `retryAfter` / `getRetryAfterSeconds()` come from the `Retry-After` header
- `MalformedError` - Malformed request message
- `CompoundError` - Multiple errors (check subproblems array)

To have the library wait for `Retry-After` and retry 429/503 responses, pass `retry: { rateLimited: true }` to `AcmeAccount`. See [RATE-LIMIT-GUIDE.md](./RATE-LIMIT-GUIDE.md).

### Error Handling Patterns

Server problems throw `AcmeError` subclasses (`RateLimitedError`, `BadNonceError`, ...). Client-side failures throw `AcmeOperationError` subclasses: `AccountError`, `OrderError`, `AuthorizationError`, `ChallengeError`, `NonceError`, `DirectoryError`, `RenewalInfoError`, and `TransportError` for a non-HTTPS or invalid URL, an oversized response body, and network failures (connection refused or reset, DNS, TLS, timeouts; the original error is `cause`, its code such as `ECONNREFUSED` is `context.code`). An aborted request rejects with the abort error, not `TransportError`. Each has an `is...Error()` guard.

**Pattern 1: Graceful Degradation**

```ts
async function createCertificateWithFallback(domain: string) {
  try {
    return await createCertificate(domain);
  } catch (error) {
    if (error instanceof RateLimitedError) {
      // Wait and retry once
      const retrySeconds = error.getRetryAfterSeconds();
      if (retrySeconds && retrySeconds < 3600) {
        // Max 1 hour
        await new Promise((resolve) => setTimeout(resolve, retrySeconds * 1000));
        return await createCertificate(domain);
      }
    }

    if (error instanceof ServerMaintenanceError) {
      // Try staging environment as fallback
      return await createCertificateStaging(domain);
    }

    throw error; // Re-throw unhandled errors
  }
}
```

**Pattern 2: Retry with Exponential Backoff**

```ts
async function robustCertificateCreation(domain: string, maxRetries = 3) {
  let attempt = 0;

  while (attempt < maxRetries) {
    try {
      return await createCertificate(domain);
    } catch (error) {
      attempt++;

      if (error instanceof BadNonceError && attempt < maxRetries) {
        // Exponential backoff for nonce errors
        const delay = Math.min(1000 * Math.pow(2, attempt), 30000);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      if (error instanceof RateLimitedError) {
        const retrySeconds = error.getRetryAfterSeconds();
        if (retrySeconds && retrySeconds < 1800) {
          // Max 30 minutes
          await new Promise((resolve) => setTimeout(resolve, retrySeconds * 1000));
          continue;
        }
      }

      // Don't retry these errors
      if (
        error instanceof ExternalAccountRequiredError ||
        error instanceof BadCSRError ||
        error instanceof RejectedIdentifierError
      ) {
        throw error;
      }

      if (attempt >= maxRetries) throw error;
    }
  }
}
```

**Pattern 3: Error Categorization**

```ts
function categorizeError(error: unknown): 'retry' | 'reconfigure' | 'fatal' {
  if (
    error instanceof RateLimitedError ||
    error instanceof BadNonceError ||
    error instanceof ServerMaintenanceError ||
    error instanceof ConnectionError
  ) {
    return 'retry';
  }

  if (
    error instanceof ExternalAccountRequiredError ||
    error instanceof BadCSRError ||
    error instanceof InvalidContactError ||
    error instanceof UnsupportedContactError
  ) {
    return 'reconfigure';
  }

  return 'fatal';
}

async function handleCertificateError(error: unknown) {
  const category = categorizeError(error);

  switch (category) {
    case 'retry':
      console.log(' Temporary issue - will retry automatically');
      break;
    case 'reconfigure':
      console.log(' Configuration issue - please check your settings');
      break;
    case 'fatal':
      console.log(' Fatal error - manual intervention required');
      break;
  }
}
```

### JSON Serialization

All ACME errors support JSON serialization for logging and debugging:

```ts
try {
  await acct.createOrder(['acme-love.com']);
} catch (error) {
  if (error instanceof AcmeError) {
    // Structured error logging
    const errorData = error.toJSON();
    console.log('ACME Error Details:', JSON.stringify(errorData, null, 2));

    // Send to monitoring system
    await sendToMonitoring({
      event: 'acme_error',
      error: errorData,
      timestamp: new Date().toISOString(),
    });
  }
}
```

**HTTP-01 Challenge with Validation**

```ts
const ready = await acct.solveHttp01(order, {
  setHttp: async (preparation) => {
    // Serve challenge at: preparation.target
    // Content: preparation.value
    console.log(`Serve ${preparation.value} at ${preparation.target}`);
  },
  waitFor: async (preparation) => {
    // Built-in HTTP validator
    const { validateHttp01ChallengeByUrl } = await import('acme-love');
    const result = await validateHttp01ChallengeByUrl(preparation.target, preparation.value);
    if (!result.ok) throw new Error('HTTP validation failed');
  },
});
```

**Custom Cryptographic Algorithms**

```ts
import { generateKeyPair, createAcmeCsr } from 'acme-love';

// High-security setup: P-521 for account, RSA-4096 for certificate
const accountAlgo = { kind: 'ec', namedCurve: 'P-521', hash: 'SHA-512' } as const;
const certAlgo = { kind: 'rsa', modulusLength: 4096, hash: 'SHA-384' } as const;

const accountKeys = await generateKeyPair(accountAlgo);
const { derBase64Url, keys: certKeys } = await createAcmeCsr(['acme-love.com'], certAlgo);

// Performance-optimized setup: P-256 for both
const fastAlgo = { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const accountKeys = await generateKeyPair(fastAlgo);
const { derBase64Url } = await createAcmeCsr(['acme-love.com'], fastAlgo);
```

An RSA **account** key should use `hash: 'SHA-256'`. Requests are signed with the JWS algorithm that matches the key's hash (RS256, RS384 or RS512), and Let's Encrypt and Pebble accept only RS256 for RSA. They reject RS384 and RS512 with `BadSignatureAlgorithmError`. Certificate keys (`createAcmeCsr`) can use any listed hash.

**Debug Logging for Library Usage**

Debug output is controlled only by the `DEBUG` environment variable and goes to stderr:

```bash
DEBUG=acme-love:* node app.js            # everything
DEBUG=acme-love:nonce,acme-love:http node app.js
```

Namespaces: `nonce`, `http`, `challenge`, `client`, `validator`, `main`.

<a id="client-initialization"></a>

## Client Initialization

ACME Love supports two convenient ways to initialize the `AcmeClient`:

<a id="method-1-using-provider-presets-recommended"></a>

### Method 1: Using Provider Presets (Recommended)

```ts
import { AcmeClient, provider } from 'acme-love';

// Using predefined provider entries (recommended)
const client = new AcmeClient(provider.letsencrypt.staging);
const client2 = new AcmeClient(provider.google.production);
const client3 = new AcmeClient(provider.zerossl.production);

// With configuration options
const client4 = new AcmeClient(provider.letsencrypt.production, {
  nonce: { maxPool: 64 },
});
```

<a id="method-2-using-string-urls"></a>

### Method 2: Using String URLs

```ts
import { AcmeClient } from 'acme-love';

// Using string URLs directly
const client = new AcmeClient('https://acme-staging-v02.api.letsencrypt.org/directory');
const client2 = new AcmeClient('https://dv.acme-v02.api.pki.goog/directory');

// Custom ACME directory
const client3 = new AcmeClient('https://my-custom-ca.com/acme/directory');
```

**Private CA, proxy and timeouts.** `http.dispatcher` takes any undici `Dispatcher`. With it you can trust a private root (step-ca, Pebble, an internal Boulder) without `NODE_EXTRA_CA_CERTS`, or send requests through a proxy. `http.timeoutMs` limits the wait for response headers, and again for each pause while the body is read. The directory GET and the certificate download are idempotent and are retried up to 3 times on network errors, 408, 429 and 5xx, with backoff and `Retry-After`. Other ACME requests are not retried automatically.

```ts
import { Agent, ProxyAgent } from 'undici';
import { readFileSync } from 'node:fs';

const privateCa = new AcmeClient('https://ca.internal:9000/acme/acme/directory', {
  http: {
    dispatcher: new Agent({ connect: { ca: readFileSync('root_ca.pem', 'utf8') } }),
    timeoutMs: 30_000,
  },
});

const viaProxy = new AcmeClient(provider.letsencrypt.production, {
  http: { dispatcher: new ProxyAgent('http://proxy.internal:3128') },
});
```

The directory is checked when it is fetched. A response without `newNonce`, `newAccount` and `newOrder`, such as an HTML page from a proxy, throws `DirectoryError`.

<a id="benefits-of-provider-presets"></a>

### Benefits of Provider Presets

**Type Safety**: Full TypeScript support with autocomplete
**Validation**: Pre-validated directory URLs
**Convenience**: No need to remember complex URLs
**Consistency**: Standardized configuration across projects
**Updates**: Automatic URL updates with library updates

**Recommendation**: Use provider presets for standard CAs (Let's Encrypt, Google, etc.) and string URLs for custom or enterprise ACME directories.

<a id="nonce-management"></a>

## Nonce Management

ACME Love includes a **NonceManager** that optimizes nonce handling for high-performance certificate operations. Nonces are automatically pooled, prefetched, and recycled to minimize network round-trips.

```ts
const client = new AcmeClient(provider.letsencrypt.production, {
  nonce: {
    maxPool: 64,
    prefetchLowWater: 12,
    prefetchHighWater: 40,
    maxAgeMs: 5 * 60_000,
  },
});
```

| Option              | Default | Description                                        |
| ------------------- | ------- | -------------------------------------------------- |
| `maxPool`           | 32      | Maximum cached nonces per namespace                |
| `prefetchLowWater`  | 0       | Start prefetch when pool below this (0 = disabled) |
| `prefetchHighWater` | 10      | Target fill level for prefetch                     |
| `maxAgeMs`          | 300000  | Discard nonces older than 5 minutes                |

For performance scenarios, per-account overrides, and advanced configuration see [docs/NONCE-MANAGER.md](./NONCE-MANAGER.md).

<a id="debug-logging"></a>

### Debug Logging

```bash
# Enable all ACME Love debug output
DEBUG=acme-love:* node your-app.js

# Available namespaces: acme-love:nonce, acme-love:http, acme-love:challenge, acme-love:client, acme-love:validator
```

<a id="advanced-validators-utilities"></a>

## Advanced Validators & Utilities

<a id="dns-validation-functions"></a>

### DNS Validation Functions

For advanced DNS-01 challenge handling, ACME Love provides powerful DNS validation utilities:

```ts
import {
  resolveAndValidateAcmeTxtAuthoritative,
  resolveAndValidateAcmeTxt,
  resolveNsToIPs,
  findZoneWithNs,
} from 'acme-love';

// Authoritative DNS validation (queries actual NS servers)
const result = await resolveAndValidateAcmeTxtAuthoritative(
  '_acme-challenge.acme-love.com',
  'expected-challenge-value',
);

if (result.ok) {
  console.log(' DNS challenge validated');
} else {
  console.log(' DNS validation failed:', result.reasons);
}

// Standard DNS validation with fallback to public resolvers
const quickResult = await resolveAndValidateAcmeTxt(
  '_acme-challenge.acme-love.com',
  'expected-challenge-value',
);
```

<a id="http-validation-functions"></a>

### HTTP Validation Functions

```ts
import { validateHttp01ChallengeByUrl, validateHttp01Challenge } from 'acme-love';

// Direct URL validation
const result = await validateHttp01ChallengeByUrl(
  'http://acme-love.com/.well-known/acme-challenge/token123',
  'expected-key-authorization',
);

// Domain + token validation
const result2 = await validateHttp01Challenge(
  'acme-love.com',
  'token123',
  'expected-key-authorization',
);
```

<a id="csr-generation"></a>

## CSR Generation

The `createAcmeCsr` helper generates everything needed for certificate finalization:

```ts
import { createAcmeCsr } from 'acme-love';

const { pem, derBase64Url, keys } = await createAcmeCsr(
  ['acme-love.com', 'www.acme-love.com'], // DNS names and/or IP addresses (first DNS name = CN)
  { kind: 'ec', namedCurve: 'P-256', hash: 'SHA-256' },
);

// pem: PEM-encoded CSR for storage
// derBase64Url: base64url DER for ACME finalize
// keys: Certificate private/public key pair
```

<a id="supported-cryptographic-algorithms-1"></a>

### Supported Cryptographic Algorithms

ACME Love supports modern cryptographic algorithms via WebCrypto API:

```ts
import { generateKeyPair, type AcmeCertificateAlgorithm } from 'acme-love';

// ECDSA with P-256 curve (Recommended - smaller keys, faster)
const ecAlgo: AcmeCertificateAlgorithm = {
  kind: 'ec',
  namedCurve: 'P-256',
  hash: 'SHA-256',
};

// ECDSA with P-384 curve (Higher security)
const ec384Algo: AcmeCertificateAlgorithm = {
  kind: 'ec',
  namedCurve: 'P-384',
  hash: 'SHA-384',
};

// RSA 2048-bit (Widely compatible, larger keys)
const rsaAlgo: AcmeCertificateAlgorithm = {
  kind: 'rsa',
  modulusLength: 2048,
  hash: 'SHA-256',
};

// RSA 4096-bit (Maximum security, slower)
const rsa4096Algo: AcmeCertificateAlgorithm = {
  kind: 'rsa',
  modulusLength: 4096,
  hash: 'SHA-256',
};

// Generate key pair with chosen algorithm
const keyPair = await generateKeyPair(ecAlgo);
```

**Algorithm Recommendations:**

- **ECDSA P-256**: Best balance of security, performance, and compatibility
- **ECDSA P-384**: For applications requiring higher security
- **RSA 2048**: For maximum compatibility with older systems
- **RSA 4096**: For maximum security (slower operations)

**Key Storage Formats:**

- **JWK** (JSON Web Key): Used for account keys and internal storage
- **PEM**: Standard format for certificate keys and CSRs
- **DER**: Binary format for ACME protocol communication

<a id="rfc-8555-compliance"></a>

## RFC 8555 Compliance

acme-love implements the ACME protocol as defined in [RFC 8555](https://www.rfc-editor.org/rfc/rfc8555). This includes the full order lifecycle (newAccount, newOrder, authorization, challenge, finalize, certificate download), JWS-signed requests with nonce replay protection, `problem+json` error handling, and Retry-After / rate-limit awareness. The library also supports RFC 8555 External Account Binding (EAB) for commercial CAs like ZeroSSL and Google Trust Services.

<a id="comparison-with-other-acme-clients"></a>

## Comparison with Other ACME Clients

| Feature          | **acme-love**                  | **acme-client** | **greenlock** | **certbot**   |
| ---------------- | ------------------------------ | --------------- | ------------- | ------------- |
| Language         | TypeScript / Node.js           | Node.js         | Node.js       | Python        |
| TypeScript types | Built-in                       | Community       | No            | N/A           |
| CLI included     | Yes                            | No              | Yes           | Yes           |
| DNS-01 / HTTP-01 | Both                           | Both            | Both          | Both          |
| Wildcard support | Yes                            | Yes             | Yes           | Yes           |
| EAB support      | Yes                            | Limited         | No            | Yes           |
| Nonce pooling    | Yes                            | No              | No            | No            |
| ESM native       | Yes                            | Yes             | No            | N/A           |
| Multiple CAs     | Let's Encrypt, ZeroSSL, Google | Let's Encrypt   | Let's Encrypt | Let's Encrypt |

acme-love focuses on a modern, typed developer experience with built-in CLI, nonce pooling for high-throughput scenarios, and first-class support for multiple ACME-compliant Certificate Authorities. If you are migrating from `acme-client`, `greenlock`, or `certbot`, the programmatic API and CLI cover the same core workflows with additional TypeScript safety and multi-CA support.
