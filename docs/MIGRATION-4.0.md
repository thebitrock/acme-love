# Migrating from 3.x to 4.0

4.0 has breaking changes in the library and the CLI. The checklist lists each one.

Node.js: 4.0 needs the same Node.js as 3.x (≥ 22.19). From 4.0 on, support for a Node.js line ends with its end of life, and raising `engines.node` past an end-of-life line ships in a minor release. 3.x gets security and critical fixes for 6 months after 4.0.0 (npm dist-tag `release-3.x`).

## Checklist

- [ ] `acme-love cert --force` is gone
- [ ] `AcmeChallenge.token`, `AcmeDirectory.revokeCert` and `keyChange` are optional; `account.kid = ...` takes an `AccountUrl`
- [ ] Internal classes and helpers are no longer exported (`AcmeHttpClient`, `AcmeOrderManager`, `AcmeChallengeSolver`, ...); `nonce` options no longer take `newNonceUrl`/`fetch`; the `kid` option takes an `AccountUrl`
- [ ] Network failures reject with `TransportError` (code in `context.code`, original error in `cause`)
- [ ] `validateHttp01Challenge()` returns `{ ok: false, reasons }` for an invalid domain instead of throwing
- [ ] `AcmeRequestSigner.signedPost(url, payload, { forceJwk, signal })` takes an options object; `signer.kid` is `AccountUrl | undefined`
- [ ] CLI: `--provider X --staging` now means X's staging (was Let's Encrypt staging); conflicting directory flags exit 2
- [ ] CLI exit codes: unknown `--account-algo`/`--cert-algo` and "Cancelled by user" exit 2 (was 1); a failed `--deploy-hook` exits 5 (was 1)
- [ ] CLI: `create-account-key` writes `./certificates/account-key.json` by default (was `./account-key.json`)
- [ ] `signedPost()`, `FetchLike` and `withNonceRetry()` use the new `AcmeResponse` type; JWS builders return `FlattenedJws`
- [ ] Removed exports: `createExternalAccountBinding()`, `AcmeAccountKeyPair`, `sleep`, `calculateRetryDelay`, `getRetryAfterMs`, `safeReadBody`
- [ ] HTTP-01 pre-checks no longer refuse private and loopback hosts: restrict untrusted URLs yourself
- [ ] Nonce prefetch is off by default: set `prefetchLowWater` if you relied on it

## `cert --force`

`--force` was never implemented. 3.x accepted it, ignored it, and printed a warning. In 4.0 the CLI rejects it as an unknown option and exits with an error. Remove the option from your scripts.

## Protocol types match what servers send

- `AcmeChallenge.token` is `ChallengeToken | undefined`: `dns-persist-01` challenges have none. Check it before use.
- `AcmeDirectory.revokeCert` and `keyChange` are optional (RFC 8555 §7.1.1 does not require them). `rolloverKey()`, `revokeCertificate()` and `revokeCertificateWithKey()` throw `AccountError` when the CA's directory lacks the URL, instead of failing with `Invalid URL: undefined`.
- The `AcmeAccount.kid` setter takes an `AccountUrl`. Brand a stored string with `asAccountUrl()`:

```ts
account.kid = asAccountUrl(savedKid);
```

## Removed exports

| Removed                                            | Replacement                                                                                                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AcmeRequestSigner.createExternalAccountBinding()` | `createExternalAccountBindingJws()`; CAs reject the compact string (RFC 8555 §7.3.4). Usually pass `externalAccountBinding` to `register()` instead. |
| `AcmeAccountKeyPair` (type)                        | `AcmeCryptoKeyPair`; the old type was used nowhere.                                                                                                  |
| `sleep`                                            | `setTimeout` from `node:timers/promises`.                                                                                                            |
| `calculateRetryDelay`, `getRetryAfterMs`           | None; internal to `withRetry`. Use `withRetry` with a `RetryConfig`.                                                                                 |
| `safeReadBody`                                     | None; internal. Read the response body yourself.                                                                                                     |

## HTTP-01 pre-check: private and loopback hosts

`validateHttp01Challenge()` and `validateHttp01ChallengeByUrl()` refused literal private and loopback IPs (`10.x`, `127.x`, `::1`, ...) and the names `localhost`, `*.localhost` and `*.local` with an `SSRF blocked` reason. The block never checked the resolved address, so it did not protect against SSRF, and it stopped pre-checks against private CAs and internal hosts. 4.0 removes it: those URLs are fetched like any other. The URL form is still checked (`http:` or `https:`, a valid host name or IP), and each redirect hop is checked the same way.

If your code passes URLs from an untrusted source to these functions, restrict the hosts before the call.

## Nonce prefetch is off by default

In 3.x, `prefetchLowWater` defaulted to 5 and `prefetchHighWater` to 10, so the first `get()` on a new `NonceManager` made 6 `newNonce` requests. Every account and every `revokeCertificateWithKey()` call paid for this. In 4.0, `prefetchLowWater` defaults to 0: one request per missing nonce, and nonces from `Replay-Nonce` headers are still reused. To keep the 3.x behaviour, pass the old values:

```ts
const account = new AcmeAccount(client, keys, {
  nonce: { prefetchLowWater: 5, prefetchHighWater: 10 },
});
```

## Internal classes are no longer public

These were exported for "advanced usage" but had no documented purpose. Some exposed undici and jose types, so a dependency update would have changed the public API.

| Removed                                            | Use instead                                                     |
| -------------------------------------------------- | --------------------------------------------------------------- |
| `AcmeHttpClient`, `ParsedResponseData`             | `AcmeClient` with the `http` option (`dispatcher`, `timeoutMs`) |
| `AcmeOrderManager`, `AcmeChallengeSolver`          | The same methods on `AcmeAccount`                               |
| `isRetryableError`, `DEFAULT_RETRY_CONFIG`         | `withRetry` with a `RetryConfig`                                |
| `buildUserAgent`                                   | `getPackageInfo()` for the name and version                     |
| `detectJwsAlgorithm`                               | None; the signer picks the algorithm from the key               |
| `AcmeClient.getHttp()`, `getDefaultNonceOptions()` | Removed from the type declarations; still used internally       |

The `nonce` option of `AcmeClient` and `AcmeAccount` now has type `NonceOptions`: the pool settings without `newNonceUrl` and `fetch`, which come from the directory and the client. The `kid` option of `AcmeAccount` takes an `AccountUrl`:

```ts
new AcmeAccount(client, keys, { kid: asAccountUrl(savedKid) });
```

## Network errors are `TransportError`

In 3.x a refused connection, DNS failure, TLS error or timeout rejected with undici's own error (`code: 'ECONNREFUSED'`, `UND_ERR_HEADERS_TIMEOUT`, ...). In 4.0 they reject with `TransportError`. The original error is `cause`, and its code is `context.code`:

```ts
try {
  await account.createOrder(['example.com']);
} catch (e) {
  if (e instanceof TransportError && e.context?.code === 'ECONNREFUSED') {
    // the CA is unreachable
  }
}
```

`TransportError.code` is `'TRANSPORT_ERROR'`, as for every `TransportError`. An aborted request (`signal`) still rejects with the abort error.

## `validateHttp01Challenge()` never throws for a bad domain

In 3.x `validateHttp01Challenge(domain, token, ...)` threw `Error('Invalid domain name: ...')` when `domain` was not a valid host name or IP, while `validateHttp01ChallengeByUrl()` returned `{ ok: false, reasons }`. In 4.0 both return the result. Check `result.ok` instead of catching. An IPv6 `domain` is now put in brackets in the URL.

## `AcmeRequestSigner.signedPost()` options

Only for code that calls the signer directly:

```ts
// 3.x
await signer.signedPost(url, payload, true, signal);
// 4.0
await signer.signedPost(url, payload, { forceJwk: true, signal });
```

`signer.kid` is `AccountUrl | undefined` (3.x used `''` for "no account yet"), and the `kid` constructor option takes an `AccountUrl`.

## CLI: `--staging` / `--production` with `--provider`

In 3.x `--staging` and `--production` always meant Let's Encrypt and silently won over `--provider`: `--provider google --staging` used Let's Encrypt staging. In 4.0 they choose the environment of `--provider`, so that command uses Google's staging directory. Without `--provider` they still mean Let's Encrypt.

These combinations now exit with code 2 instead of picking one flag silently: `--staging --production`, `--staging --env production` (and the reverse), `--directory` with `--provider`, `--env`, `--staging` or `--production`, and an environment a provider lacks (`--provider zerossl --staging`).

## CLI exit codes

| Case                                                              | 3.x | 4.0 |
| ----------------------------------------------------------------- | --- | --- |
| Unknown `--account-algo` / `--cert-algo` value                    | 1   | 2   |
| A confirmation prompt answered with no ("Cancelled by user")      | 1   | 2   |
| `--deploy-hook` failed after the certificate and key were written | 1   | 5   |

Exit 1 now means only an unexpected error. With 5, a script knows the new certificate is in place and only the reload failed.

## CLI: `create-account-key` default path

In 3.x `create-account-key` wrote `./account-key.json`, but `cert`, `renew`, `revoke` and `account` read `./certificates/account-key.json`, so `cert` did not find the new key and created another one. In 4.0 the default is `./certificates/account-key.json`. Scripts that pass `-o` are not affected. If you have a key at `./account-key.json`, move it or pass `--account-key ./account-key.json`.

## Own response and JWS types

`AcmeRequestSigner.signedPost()`, `NonceManager.withNonceRetry()` and the `FetchLike` function of `NonceManager` used undici's response type. In 4.0 they use `AcmeResponse`:

```ts
interface AcmeResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}
```

A custom `fetch` for `NonceManager` returns only these three fields; undici's `trailers`, `opaque` and `context` are no longer required. `createKeyChangeJws()` and `createExternalAccountBindingJws()` return `FlattenedJws` (`{ protected, payload, signature }`) instead of jose's `FlattenedJWS`. Both types are exported.
