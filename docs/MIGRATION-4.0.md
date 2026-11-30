# Migrating from 3.x to 4.0

4.0 removes deprecated and internal library exports and one CLI option.

## Checklist

- [ ] `acme-love cert --force` is gone
- [ ] Removed exports: `createExternalAccountBinding()`, `AcmeAccountKeyPair`, `sleep`, `calculateRetryDelay`, `getRetryAfterMs`, `safeReadBody`

## `cert --force`

`--force` was never implemented. 3.x accepted it, ignored it, and printed a warning. In 4.0 the CLI rejects it as an unknown option and exits with an error. Remove the option from your scripts.

## Removed exports

| Removed                                            | Replacement                                                                                                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AcmeRequestSigner.createExternalAccountBinding()` | `createExternalAccountBindingJws()`; CAs reject the compact string (RFC 8555 §7.3.4). Usually pass `externalAccountBinding` to `register()` instead. |
| `AcmeAccountKeyPair` (type)                        | `AcmeCryptoKeyPair`; the old type was used nowhere.                                                                                                  |
| `sleep`                                            | `setTimeout` from `node:timers/promises`.                                                                                                            |
| `calculateRetryDelay`, `getRetryAfterMs`           | None; internal to `withRetry`. Use `withRetry` with a `RetryConfig`.                                                                                 |
| `safeReadBody`                                     | None; internal. Read the response body yourself.                                                                                                     |
