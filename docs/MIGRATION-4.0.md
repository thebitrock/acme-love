# Migrating from 3.x to 4.0

4.0 changes the HTTP-01 pre-check and one CLI option.

## Checklist

- [ ] `acme-love cert --force` is gone
- [ ] HTTP-01 pre-checks no longer refuse private and loopback hosts: restrict untrusted URLs yourself

## `cert --force`

`--force` was never implemented. 3.x accepted it, ignored it, and printed a warning. In 4.0 the CLI rejects it as an unknown option and exits with an error. Remove the option from your scripts.

## HTTP-01 pre-check: private and loopback hosts

`validateHttp01Challenge()` and `validateHttp01ChallengeByUrl()` refused literal private and loopback IPs (`10.x`, `127.x`, `::1`, ...) and the names `localhost`, `*.localhost` and `*.local` with an `SSRF blocked` reason. The block never checked the resolved address, so it did not protect against SSRF, and it stopped pre-checks against private CAs and internal hosts. 4.0 removes it: those URLs are fetched like any other. The URL form is still checked (`http:` or `https:`, a valid host name or IP), and each redirect hop is checked the same way.

If your code passes URLs from an untrusted source to these functions, restrict the hosts before the call.
