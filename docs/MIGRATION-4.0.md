# Migrating from 3.x to 4.0

4.0 makes no changes to the library API. The only change is in the CLI.

## Checklist

- [ ] `acme-love cert --force` is gone

## `cert --force`

`--force` was never implemented. 3.x accepted it, ignored it, and printed a warning. In 4.0 the CLI rejects it as an unknown option and exits with an error. Remove the option from your scripts.
