# Migrating from 2.x to 3.0

3.0 removes legacy code and tightens types. The ACME flow is the same: `AcmeClient`, `AcmeAccount`, `createOrder`, `solveDns01` / `solveHttp01`, `finalize`, `downloadCertificate`. Most code needs no change apart from the items below. The CLI commands and options do not change.

## Checklist

- [ ] Node.js **22.19** or newer
- [ ] `directory`, `directories`, `letsencrypt` → `provider`
- [ ] `provider.buypass` is gone
- [ ] `ACMEOrder` / `ACMEChallenge` / `ACMEAuthorization` → `AcmeOrder` / `AcmeChallenge` / `AcmeAuthorization`
- [ ] `RateLimiter`, `RateLimitError` and `NonceManagerOptions.rateLimiter` are gone
- [ ] middleware pipeline, `JoseAcmeSigner` and `AcmeSigner` are gone
- [ ] `AcmeClient.getDefaultNonce()` is gone
- [ ] a CSR passed to `finalize()` must be a `Base64UrlString`
- [ ] `register()` / `getAccount()` return `AcmeAccountObject`
- [ ] `downloadCertificate()` throws when the response is not a PEM chain

## Node.js 22.19+

2.x supported Node 20. 3.0 requires Node 22.19 or newer, because undici 8 needs it. The `os` and `cpu` restrictions in `package.json` are removed.

Node 20 users: stay on `acme-love@2` (`npm i acme-love@^2`). The `2.x` branch gets security and critical fixes until **2027-05-31**, and no new features.

`AcmeCryptoKeyPair.publicKey` / `privateKey` now have Node's `webcrypto.CryptoKey` type, not the `CryptoKey` type from `@peculiar/webcrypto`. The runtime objects are the same. Only code that imported the `@peculiar` type changes:

```ts
// 2.x
import type { CryptoKey } from '@peculiar/webcrypto';
// 3.0
import type { webcrypto } from 'node:crypto';
type CryptoKey = webcrypto.CryptoKey;
```

## Directory presets

```ts
// 2.x
import { directory, directories, letsencrypt } from 'acme-love';
new AcmeClient(directory.letsencrypt.staging);
new AcmeClient(letsencrypt.staging.directoryUrl);

// 3.0
import { provider } from 'acme-love';
new AcmeClient(provider.letsencrypt.staging);
```

`provider.buypass` is removed, because Buypass ended its ACME service in 2025. There is no replacement. Choose another CA in `provider` (`letsencrypt`, `zerossl`, `google`) or pass the directory URL of your CA.

## Renamed types

| 2.x                 | 3.0                 |
| ------------------- | ------------------- |
| `ACMEOrder`         | `AcmeOrder`         |
| `ACMEChallenge`     | `AcmeChallenge`     |
| `ACMEAuthorization` | `AcmeAuthorization` |

## Rate limits and retries

`RateLimiter`, `RateLimiterOptions`, `RateLimitError` and their methods (`getRateLimitStatus`, `clearRateLimit`, `getKnownEndpoints`, `getStatus`) are removed. The library now has only one retry mechanism.

**Retries of `newNonce`** are configured on the nonce manager:

```ts
// 2.x
new AcmeClient(url, { nonce: { rateLimiter: new RateLimiter({ maxRetries: 5 }) } });

// 3.0
new AcmeClient(url, { nonce: { retry: { maxRetries: 5, baseDelayMs: 1000, maxDelayMs: 30000 } } });
```

When the retries run out, the client throws the last error (message `newNonce failed: HTTP 429`, with `statusCode` and `headers`). It no longer throws `RateLimitError`. The client also no longer waits 100 ms between `newNonce` requests.

**Waiting for `Retry-After` on signed requests** is new in 3.0 and off by default:

```ts
const account = new AcmeAccount(client, keys, {
  retry: { rateLimited: true, maxRetries: 3, maxWaitMs: 60_000 },
});
```

The debug namespace `acme-love:ratelimit` is removed. Retries are logged under `acme-love:http`.

## Removed exports with no replacement

| Removed                                                                                                                                                                                                                                               | Use instead                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `MiddlewarePipeline`, `createDefaultPipeline`, `timingMiddleware`, `loggingMiddleware`, `statusValidationMiddleware`, `userAgentMiddleware`, `rateLimitMiddleware`, `acmeMiddleware`, and the types `Middleware`, `RequestContext`, `ResponseContext` | Wrap `AcmeHttpClient`, or the `fetch` that you pass to `NonceManager`                                       |
| `JoseAcmeSigner`, `AcmeSigner`                                                                                                                                                                                                                        | `AcmeRequestSigner` (`signedPost`, `keyAuthorization`, `createExternalAccountBindingJws`)                   |
| `AcmeClient.getDefaultNonce()`                                                                                                                                                                                                                        | No request used it. Pass nonce options to `AcmeClient` or `AcmeAccount`, or create your own `NonceManager`. |
| `AcmeAccountOptions._signer`, `_orders`, `_challenges`                                                                                                                                                                                                | none (these options were for tests only)                                                                    |
| `AcmeChallengeSolver.resolveAuthorization`                                                                                                                                                                                                            | Override `AcmeChallengeSolver.getAuthorization()`                                                           |
| `dist/lib/demo.js`, `example.js`, `compat-test.js`                                                                                                                                                                                                    | none                                                                                                        |

If you subclass `AcmeAccount` and override `getAuthorization()`, the override no longer changes which authorization `solveDns01` / `solveHttp01` read.

## Branded types

Some values now have branded string types (see [Branded values](./LIBRARY.md#branded-values)). At runtime they are still strings. You can assign a branded value to a `string`. To go the other way, from a `string` to a branded type, call one of the `as*()` helpers.

```ts
// CSR from createAcmeCsr: no change
const { derBase64Url } = await createAcmeCsr(domains, algo);
await account.finalize(order, derBase64Url);

// CSR from another tool
import { asBase64Url } from 'acme-love';
await account.finalize(order, asBase64Url(csrDerBase64Url)); // 2.x: plain string
```

| API                                         | 2.x type                  | 3.0 type            |
| ------------------------------------------- | ------------------------- | ------------------- |
| `finalize(order, csr)` (the `csr` argument) | `string`                  | `Base64UrlString`   |
| `downloadCertificate()`                     | `string`                  | `PemString`         |
| `register().accountUrl`, `account.kid`      | `string`                  | `AccountUrl`        |
| `register().account`, `getAccount()`        | `Record<string, unknown>` | `AcmeAccountObject` |
| `AcmeChallenge.token`                       | `string`                  | `ChallengeToken`    |
| `AcmeClient.directoryUrl`                   | `string`                  | `DirectoryUrl`      |
| `NonceManager.get()`                        | `string`                  | `Nonce`             |

`AcmeAccountObject` has the RFC 8555 fields: `status`, `contact`, `termsOfServiceAgreed`, `externalAccountBinding` and `orders`. If your code reads other keys, cast the object.

`downloadCertificate()` now checks the response. If the body is not a PEM certificate chain, it throws `OrderError`. In 2.x it returned the body unchanged.

`AcmeDirectory` has two new optional fields: `renewalInfo` (ARI, RFC 9773) and `meta.profiles`.

## Dependencies

| Package             | 2.x | 3.0 |
| ------------------- | --- | --- |
| `undici`            | 7   | 8   |
| `commander`         | 14  | 15  |
| `chalk`             | 5   | 6   |
| `ora`               | 8   | 10  |
| `@inquirer/prompts` | 7   | 8.7 |

These upgrades affect you only if your code imports these packages and relies on the version that acme-love installed for it.
