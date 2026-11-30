# Testing

Coverage is reported on [Codecov](https://codecov.io/gh/thebitrock/acme-love); `npm run test:coverage` enforces a minimum.

| Command                                                                                    | What it runs                                                                                            |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `npm test`                                                                                 | Unit and CLI tests, offline and deterministic                                                           |
| `npm run test:coverage`                                                                    | Unit tests with coverage and thresholds                                                                 |
| `scripts/pebble.sh up && PEBBLE_DIRECTORY=https://localhost:14000/dir npm run test:pebble` | Full ACME flows against a local [Pebble](https://github.com/letsencrypt/pebble) CA (Docker); runs in CI |
| `npm run test:e2e`                                                                         | Let's Encrypt staging (network; set `ACME_E2E_ENABLED=1`); manual runs only                             |

## Where tests go

- `__tests__/unit/` and `__tests__/cli/`: mocked HTTP and DNS, no network. A protocol change needs a test that drives more than one request or poll cycle.
- `__tests__/pebble/`: real ACME flows against Pebble and challtestsrv. Host ports can be changed with `PEBBLE_PORT`, `PEBBLE_EAB_PORT` and `CHALLTESTSRV_PORT` (and the matching `PEBBLE_DIRECTORY`, `PEBBLE_EAB_DIRECTORY`, `CHALLTESTSRV_URL`).
- `__tests__/e2e/`: Let's Encrypt **staging** only. Never point a test at a production directory.

## Test accounts for e2e runs

The e2e tests reuse accounts stored in `e2e-test-accounts/` (git-ignored) to stay under Let's Encrypt's registration limits:

```bash
npm run accounts list
npm run accounts create my-test-account
npm run accounts cleanup 24   # delete accounts older than 24 hours
```
