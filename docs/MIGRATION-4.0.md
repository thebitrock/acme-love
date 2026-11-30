# Migrating from 3.x to 4.0

4.0 changes one library default and one CLI option.

## Checklist

- [ ] `acme-love cert --force` is gone
- [ ] Nonce prefetch is off by default: set `prefetchLowWater` if you relied on it

## `cert --force`

`--force` was never implemented. 3.x accepted it, ignored it, and printed a warning. In 4.0 the CLI rejects it as an unknown option and exits with an error. Remove the option from your scripts.

## Nonce prefetch is off by default

In 3.x, `prefetchLowWater` defaulted to 5 and `prefetchHighWater` to 10, so the first `get()` on a new `NonceManager` made 6 `newNonce` requests. Every account and every `revokeCertificateWithKey()` call paid for this. In 4.0, `prefetchLowWater` defaults to 0: one request per missing nonce, and nonces from `Replay-Nonce` headers are still reused. To keep the 3.x behaviour, pass the old values:

```ts
const account = new AcmeAccount(client, keys, {
  nonce: { prefetchLowWater: 5, prefetchHighWater: 10 },
});
```
