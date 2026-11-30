# Migrating from 3.x to 4.0

4.0 changes some protocol types and one CLI option.

## Checklist

- [ ] `acme-love cert --force` is gone
- [ ] `AcmeChallenge.token`, `AcmeDirectory.revokeCert` and `keyChange` are optional; `account.kid = ...` takes an `AccountUrl`

## `cert --force`

`--force` was never implemented. 3.x accepted it, ignored it, and printed a warning. In 4.0 the CLI rejects it as an unknown option and exits with an error. Remove the option from your scripts.

## Protocol types match what servers send

- `AcmeChallenge.token` is `ChallengeToken | undefined`: `dns-persist-01` challenges have none. Check it before use.
- `AcmeDirectory.revokeCert` and `keyChange` are optional (RFC 8555 §7.1.1 does not require them). `rolloverKey()`, `revokeCertificate()` and `revokeCertificateWithKey()` throw `AccountError` when the CA's directory lacks the URL, instead of failing with `Invalid URL: undefined`.
- The `AcmeAccount.kid` setter takes an `AccountUrl`. Brand a stored string with `asAccountUrl()`:

```ts
account.kid = asAccountUrl(savedKid);
```
