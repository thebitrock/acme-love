# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## What This Is

`acme-love` is an RFC 8555 ACME v2 client library and CLI for Node.js/TypeScript, published to npm. It issues and revokes TLS certificates with Let's Encrypt, ZeroSSL, Google Trust Services and custom ACME CAs. Supports DNS-01 and HTTP-01 challenges, wildcard domains, and External Account Binding (EAB).

Planned work, known bugs and their order live in GitHub issues; start from the pinned roadmap: https://github.com/thebitrock/acme-love/issues/42

## Commands

```bash
npm run build           # Production build: src/ only, emits to dist/ (this is what is published); same as build:prod
npm test                # __tests__/unit/ and __tests__/cli/: offline, deterministic
npm run test:unit       # __tests__/unit/ only
npm run test:coverage   # Unit tests with coverage report
scripts/pebble.sh up && PEBBLE_DIRECTORY=https://localhost:14000/dir npm run test:pebble
                        # Integration tests against a local Pebble CA (Docker; runs in CI)
npm run test:e2e        # E2E against Let's Encrypt staging (network; skipped in CI unless ACME_E2E_ENABLED=1)
npm run lint:check      # ESLint
npm run lint:arch       # dependency-cruiser layer rules
npm run lint:pkg        # publint + arethetypeswrong on the packed package (after build:prod)
npm run format:check    # Prettier
npm run lint:format     # Fix lint and format
npm run toc             # Regenerate the README table of contents (CI runs toc:check)
npm run cli -- --help   # Run the CLI from source (tsx)
```

Run one test file:

```bash
cross-env NODE_OPTIONS=--experimental-vm-modules npx jest __tests__/unit/some-file.test.ts
```

Every Jest invocation needs `NODE_OPTIONS=--experimental-vm-modules` (ESM). The npm scripts set it.

## Definition of Done

Before reporting a code change as finished, run all of these and report the real result:

```bash
npm run lint:check && npm run lint:arch && npm run format:check
npx tsc -p tsconfig.prod.json --noEmit
npx tsc -p tsconfig.json --noEmit    # tests and examples (ts-jest does not type-check)
npm test
```

- After changing README headings, run `npm run toc`; CI fails on a stale table of contents. `npm run links:check` checks relative links and anchors in every Markdown file.
- A bug fix comes with a test that fails without the fix.
- A change to protocol behaviour (anything in `src/lib/core/`, `managers/`, `transport/`) needs a test that drives more than one request/poll cycle. Unit tests mock every HTTP exchange, so single-step mocks have hidden real defects before (see issues #14, #15).
- If a change alters the public API, update `README.md` and `docs/` in the same change.

## Architecture

Two entry points:

- **`src/index.ts`** — library entry. Re-exports `src/lib/index.ts` and `src/directory.ts`.
- **`src/cli.ts`** — CLI entry. Delegates to `src/cli/program.ts` and `src/cli/commands/`.

### `src/lib/` layers

| Layer           | Files                                                                                                              | Purpose                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **core/**       | `acme-client.ts`, `acme-account.ts`, `acme-request-signer.ts`, `acme-order-manager.ts`, `acme-challenge-solver.ts` | ACME protocol. `AcmeClient` fetches the directory. `AcmeAccount` is the public facade over the signer (JWS + nonce), order manager and challenge solver.                 |
| **transport/**  | `http-client.ts`, `retry.ts`                                                                                       | HTTP over `undici` (`http-client.ts`). `retry.ts` (`withRetry`) is the only retry mechanism: `NonceManager` and opt-in `AcmeAccountOptions.retry` use it.                |
| **managers/**   | `nonce-manager.ts`                                                                                                 | Nonce pool per namespace (RFC 8555 §6.5), badNonce retry. `newNonce` fetches retry through `transport/retry.ts` (`withRetry`), the only retry mechanism since 3.0 (#57). |
| **crypto/**     | `csr.ts`                                                                                                           | Key generation (ECDSA P-256/384/521, RSA 2048/3072/4096) and CSR creation with `@peculiar/x509` on Node's WebCrypto. JWS signing lives in `core/acme-request-signer.ts`. |
| **challenges/** | `dns-txt-validator.ts`, `http-validator.ts`                                                                        | Client-side pre-checks that a DNS-01 TXT record / HTTP-01 file is in place. They do not talk to the ACME server.                                                         |
| **errors/**     | `acme-server-errors.ts`, `acme-operation-errors.ts`, `factory.ts`, `codes.ts`                                      | Typed errors. `createErrorFromProblem()` maps RFC 7807 problem documents to classes; `*OperationError` classes cover client-side failures.                               |
| **types/**      | `directory.ts`, `order.ts`, `status.ts`, `branded.ts`                                                              | Protocol object types and status constants.                                                                                                                              |
| **constants/**  | `defaults.ts`, `status.ts`                                                                                         | Default timings and pool sizes; `status.ts` holds `REVOCATION_REASON`. Status constants live in `types/status.ts`.                                                       |
| **utils/**      | `debug.ts`, `user-agent.ts`, `index.ts`                                                                            | Debug logger, User-Agent builder, PEM/body helpers.                                                                                                                      |

Request path: `AcmeAccount` → `AcmeRequestSigner.signedPost()` → `NonceManager.withNonceRetry()` → `AcmeHttpClient.post()`.

### `src/directory.ts`

Preset ACME directory URLs, exported as `provider` (Let's Encrypt, Google Trust Services, ZeroSSL). `directory`, `directories`, `letsencrypt` and the Buypass preset were removed in 3.0 (#70).

### `src/cli/`

Built with `commander`; prompts use `@inquirer/prompts`. `program.ts` registers `cert`, `create-account-key` and `interactive`. CLI code imports the library through `src/index.ts`, never the other way round.

## Conventions

- **Pure ESM** (`"type": "module"`). Internal imports use `.js` extensions. `require`, `__dirname` and `__filename` do not exist at runtime; use `import.meta.url`.
- **Strict TypeScript**: `noUnusedLocals`, `noUnusedParameters`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`. With `exactOptionalPropertyTypes`, do not pass `undefined` for an optional property; omit it (see the conditional spreads in `acme-account.ts`).
- **Two tsconfigs**: `tsconfig.json` (dev: `src/`, `__tests__/`, `examples/`) and `tsconfig.prod.json` (`rootDir: ./src`, no sourcemaps).
- **Prettier**: single quotes, trailing commas, 100 columns, LF.
- **Debug logging**: `DEBUG=acme-love:*`; namespaces `nonce`, `http`, `challenge`, `client`, `validator`, `main`. Use the helpers in `utils/debug.ts`, not `console.log`, in `src/lib/`.
- **Node support**: `engines.node` in `package.json` is the contract. Do not use APIs newer than the lowest supported version. Raising it past an end-of-life Node line is a minor release (`feat:`), not a major (policy since 4.0).

## Architecture Rules

### Layer dependencies (enforced by `npm run lint:arch`)

```
cli/ ──→ lib/core/ ──→ lib/transport/
              ├──→ lib/managers/
              ├──→ lib/crypto/
              └──→ lib/challenges/

lib/types/, lib/errors/, lib/utils/, lib/constants/ ← shared, no upward deps
```

Forbidden:

- `lib/` importing from `cli/`
- `transport/` or `managers/` importing from `core/`
- `types/` or `errors/` importing from `core`, `transport`, `managers`, `challenges`
- circular dependencies

### ESLint strict rules (`src/lib/` only, all `error`)

- `no-explicit-any`
- `no-non-null-assertion`
- `explicit-function-return-type`
- `explicit-member-accessibility` (`public` / `private` / `protected` on every member; constructors without modifier)

Tests in `__tests__/` are exempt.

### Public API and versioning

- Everything exported from `src/lib/index.ts` and `src/directory.ts` is public API. Removing or renaming an export, or changing a signature, is a breaking change.
- New exports go through `src/lib/index.ts` explicitly; no `export *` from implementation files.
- Do not add test-only hooks to public option types.
- Do not add a runtime dependency without a clear need. CLI dependencies are installed for every library user.

### Protocol rules

- Cite the RFC section in the JSDoc of anything that implements protocol behaviour (`@see https://datatracker.ietf.org/doc/html/rfc8555#section-…`).
- ACME requests are HTTPS only. URLs that come from the server (`Location`, directory entries, order fields) are untrusted: validate them before use.
- Authenticated reads are POST-as-GET (`signedPost(url, null)`), never plain GET.
- An order's own URL is not part of the order body. It comes from the `Location` header and must be carried along by the client.
- Honour terminal states: `invalid` on an order, authorization or challenge ends polling with the server's error.
- Never log account private keys, EAB HMAC keys or full JWS bodies.

### Errors

- Server responses → `createErrorFromProblem(body)`.
- Client-side failures in the ACME flow → `AccountError`, `OrderError`, `AuthorizationError`, `ChallengeError` factory methods in `errors/acme-operation-errors.ts`. Add a factory method rather than throwing a bare `Error`.
- Do not swallow errors with an empty `catch`. If a fallback is intended, say why in a comment.

### Branded types

`src/lib/types/branded.ts` defines `AccountUrl`, `Nonce`, `Base64UrlString`, `PemString`, `ChallengeToken`, `DirectoryUrl` with `asAccountUrl()`, `asNonce()`, etc. Use them in new or changed signatures, and brand values at trust boundaries (after validation, after parsing a server response) with the helper functions, never with a direct cast. The core API uses them: `AcmeAccount.kid` and `register().accountUrl` (`AccountUrl`), `finalize()` CSR (`Base64UrlString`, as returned by `createAcmeCsr()`), `downloadCertificate()` (`PemString`), `AcmeChallenge.token` (`ChallengeToken`), `AcmeClient.directoryUrl` (`DirectoryUrl`), `NonceManager.get()` (`Nonce`).

## Tests

- New unit tests go in `__tests__/unit/<module>.test.ts`. `npm test` runs `__tests__/unit/` and `__tests__/cli/` only.
- Import test globals from `@jest/globals`.
- `npm test` must stay offline and deterministic. Anything that calls a real CA belongs in `__tests__/e2e/`.
- Full protocol flows against a real ACME server go in `__tests__/pebble/` (Pebble + challtestsrv from `scripts/pebble.sh`). Host ports are overridable with `PEBBLE_PORT`, `PEBBLE_EAB_PORT`, `CHALLTESTSRV_PORT` (and the matching `PEBBLE_DIRECTORY`, `PEBBLE_EAB_DIRECTORY`, `CHALLTESTSRV_URL`).
- Use the Let's Encrypt **staging** directory for manual runs. Never point tests or examples at a production directory.
- Fake timers or injected delays for polling code; do not add real multi-second sleeps to unit tests.

## Git and Releases

- Work on `development` (or a branch from it); open a PR to `main`. CI runs on PRs to `main` and pushes to `main` only.
- A push to `main` runs semantic-release, which publishes to npm. Commit types decide the version:
  - `fix:` / `perf:` → patch
  - `feat:` → minor
  - `docs(readme):` → patch: npm shows the README of the latest release, so a README change users should see on npmjs.com needs a release
  - `feat!:` / `fix!:` or a `BREAKING CHANGE:` footer → major
  - `docs:`, `test:`, `refactor:`, `chore:`, `ci:` → no release
- Use the type that matches the effect on users. A refactor that changes exported behaviour is not `refactor:`.
- `CHANGELOG.md` and the `version` field are written by the release job. Do not edit them by hand.
- Do not commit or push unless asked.

## Issues

- Milestones: `2.7 – stabilization` (fixes, no breaking changes), `3.0 – modernization` (breaking cleanup), `Backlog – features`.
- Labels: `bug`, `enhancement`, `refactor`, `dependencies`, `ci`, `tests`, `cli`, `documentation`, `security`, `rfc-compliance`, `breaking-change`, `needs-verification`, `priority:high`.
- Issue titles follow the Conventional Commits form of the commit that will close them.
- When a task turns up a defect outside its scope, open an issue instead of widening the change.
