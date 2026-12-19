## [4.0.3](https://github.com/thebitrock/acme-love/compare/v4.0.2...v4.0.3) (2026-12-19)

### Bug Fixes

- **deps:** bump the npm-minor-patch group with 8 updates ([4ab7d0e](https://github.com/thebitrock/acme-love/commit/4ab7d0ead9ce3969a02e09f52ba1328c4fe01feb))

## [4.0.2](https://github.com/thebitrock/acme-love/compare/v4.0.1...v4.0.2) (2026-12-11)

### Bug Fixes

- **deps:** bump the npm-minor-patch group with 3 updates ([fcd264f](https://github.com/thebitrock/acme-love/commit/fcd264f42f46ff990f98ff8cbc2450dbb67c1494))

## [4.0.1](https://github.com/thebitrock/acme-love/compare/v4.0.0...v4.0.1) (2026-12-01)

### Documentation

- **readme:** publish the Ecosystem section with acme-love-spaceship to npm ([7446302](https://github.com/thebitrock/acme-love/commit/744630298c462449068cd5cb801daaef1be3caae))

## [4.0.0](https://github.com/thebitrock/acme-love/compare/v3.17.2...v4.0.0) (2026-11-30)

### ⚠ BREAKING CHANGES

- those signatures use the new exported AcmeResponse
  ({ statusCode, headers, body }); createKeyChangeJws() and
  createExternalAccountBindingJws() return FlattenedJws
  ({ protected, payload, signature }).
- **cli:** create-account-key defaults to
  ./certificates/account-key.json. Pass -o to keep another path.
- **cli:** unknown algorithm values and "Cancelled by user" exit 2;
  a failed --deploy-hook exits 5 (the new certificate and key are in place).
- **cli:** with --provider, --staging/--production choose that
  provider's environment. --staging with --production or a different --env,
  and --directory with any other directory flag, exit with code 2.
- **core:** AcmeRequestSigner.signedPost() takes
  { forceJwk?, signal? } as its third argument; signer.kid is
  AccountUrl | undefined and the kid constructor option takes an AccountUrl.
- **challenges:** validateHttp01Challenge() resolves with { ok: false,
  reasons } for an invalid domain instead of rejecting.
- **transport:** network failures reject with TransportError instead of
  undici's errors. Read the system/undici code from error.context.code (or
  error.cause). See docs/MIGRATION-4.0.md.
- AcmeHttpClient, ParsedResponseData, isRetryableError,
  DEFAULT_RETRY_CONFIG, buildUserAgent, detectJwsAlgorithm, AcmeOrderManager
  and AcmeChallengeSolver are no longer exported; AcmeClient.getHttp() and
  getDefaultNonceOptions() are internal. The nonce option of AcmeClient and
  AcmeAccount is NonceOptions (no newNonceUrl or fetch). AcmeAccountOptions.kid
  is an AccountUrl. See docs/MIGRATION-4.0.md.
- **types:** AcmeChallenge.token, AcmeDirectory.revokeCert and
  AcmeDirectory.keyChange are optional; AcmeAccount.kid must be set with an
  AccountUrl (asAccountUrl()). See docs/MIGRATION-4.0.md.
- removed AcmeRequestSigner.createExternalAccountBinding()
  (use createExternalAccountBindingJws(), or externalAccountBinding in
  register()), the unused AcmeAccountKeyPair type (use AcmeCryptoKeyPair),
  and the internal helpers sleep, calculateRetryDelay, getRetryAfterMs and
  safeReadBody. docs/MIGRATION-4.0.md lists the replacements.
- **challenges:** validateHttp01Challenge() and validateHttp01ChallengeByUrl()
  no longer reject private, loopback, localhost or .local hosts. Callers that
  pass untrusted URLs must restrict them before the call.
- **managers:** NonceManager no longer prefetches nonces by default. Pass
  nonce: { prefetchLowWater: 5, prefetchHighWater: 10 } to keep the 3.x
  behaviour.
- **cli:** `acme-love cert --force` fails with "unknown option
  '--force'". Remove the flag from scripts; it never had an effect. See
  docs/MIGRATION-4.0.md.

### Features

- **transport:** wrap network errors in TransportError ([fbe98da](https://github.com/thebitrock/acme-love/commit/fbe98da8dfb7bd38678103d2efb9e26991ce6383)), closes [#183](https://github.com/thebitrock/acme-love/issues/183)

### Bug Fixes

- **challenges:** validateHttp01Challenge returns a result for an invalid domain ([4c33543](https://github.com/thebitrock/acme-love/commit/4c3354329422ed243be87f6270e1d7f7da20ef8b)), closes [#184](https://github.com/thebitrock/acme-love/issues/184)
- **cli:** --staging and --production select the --provider environment ([8c4a970](https://github.com/thebitrock/acme-love/commit/8c4a970f3fda673a7cfff62c6d2cf1d31912b1db)), closes [#186](https://github.com/thebitrock/acme-love/issues/186)
- **cli:** create-account-key writes where cert and renew look for the key ([6bb6853](https://github.com/thebitrock/acme-love/commit/6bb6853af58ff6620d0ba1ec9681b6ac99b123d4)), closes [#188](https://github.com/thebitrock/acme-love/issues/188)
- **cli:** exit codes follow the documented table ([bcf3a70](https://github.com/thebitrock/acme-love/commit/bcf3a707e14f21a66416208532347767859a28ee)), closes [#187](https://github.com/thebitrock/acme-love/issues/187)

### Performance Improvements

- **managers:** turn nonce prefetch off by default ([282b13e](https://github.com/thebitrock/acme-love/commit/282b13e3c96f4fc9a07f2389a22583b69ee8cdcf)), closes [#151](https://github.com/thebitrock/acme-love/issues/151)

### Miscellaneous Chores

- **cli:** remove the hidden no-op --force option from cert ([ae559da](https://github.com/thebitrock/acme-love/commit/ae559dac659ef4ee8c463bbc15a075754dc4fbee)), closes [#115](https://github.com/thebitrock/acme-love/issues/115)

### Code Refactoring

- **challenges:** remove the HTTP-01 pre-check SSRF block ([5dc99d9](https://github.com/thebitrock/acme-love/commit/5dc99d95363fc1d87837e0b7d0319e11b2833fd5)), closes [#152](https://github.com/thebitrock/acme-love/issues/152)
- **core:** signedPost options object; signer kid is AccountUrl | undefined ([a76c878](https://github.com/thebitrock/acme-love/commit/a76c8787b2424ec02f9afeedc002a7821230d472)), closes [#185](https://github.com/thebitrock/acme-love/issues/185)
- own response and JWS types instead of undici and jose types in the public API ([f506faf](https://github.com/thebitrock/acme-love/commit/f506fafaba515f8eb9cd62dee36650759c41507b)), closes [#198](https://github.com/thebitrock/acme-love/issues/198)
- remove deprecated and internal exports ([d47e1f2](https://github.com/thebitrock/acme-love/commit/d47e1f2dcd569f7151555260b5db22c08d45da98)), closes [#149](https://github.com/thebitrock/acme-love/issues/149)
- stop exporting transport and protocol internals; narrow nonce and kid options ([61b17c3](https://github.com/thebitrock/acme-love/commit/61b17c3bc38726d297beccb26c3b21a5e9ce1ee9)), closes [#182](https://github.com/thebitrock/acme-love/issues/182)
- **types:** make protocol types match what servers send ([0e40504](https://github.com/thebitrock/acme-love/commit/0e40504693c436543470d11b382d9d6e23aa84d5)), closes [#150](https://github.com/thebitrock/acme-love/issues/150)

## [3.17.2](https://github.com/thebitrock/acme-love/compare/v3.17.1...v3.17.2) (2026-11-30)

### Bug Fixes

- **cli:** ask for --email only when a new account is registered ([70d9b9f](https://github.com/thebitrock/acme-love/commit/70d9b9f7a57031112bf099cb4e86dd37062458f5)), closes [#130](https://github.com/thebitrock/acme-love/issues/130)

## [3.17.1](https://github.com/thebitrock/acme-love/compare/v3.17.0...v3.17.1) (2026-11-30)

### Performance Improvements

- **cli:** drop ora and chalk; progress lines and node:util styleText ([2111f5b](https://github.com/thebitrock/acme-love/commit/2111f5b7d5728710d9b639e08a9f54170f83b6b2)), closes [#148](https://github.com/thebitrock/acme-love/issues/148)

## [3.17.0](https://github.com/thebitrock/acme-love/compare/v3.16.0...v3.17.0) (2026-11-30)

### Features

- **cli:** --dns-timeout and --no-precheck for the local challenge check ([f53a33d](https://github.com/thebitrock/acme-love/commit/f53a33da0480dbaae159591a30af9a4fc1bba75b)), closes [#132](https://github.com/thebitrock/acme-love/issues/132)

## [3.16.0](https://github.com/thebitrock/acme-love/compare/v3.15.0...v3.16.0) (2026-11-30)

### Features

- **cli:** --deploy-hook runs only when a new certificate was written ([4b5e88e](https://github.com/thebitrock/acme-love/commit/4b5e88edc0554f88cbc181cda20094bca33996f3)), closes [#141](https://github.com/thebitrock/acme-love/issues/141)

## [3.15.0](https://github.com/thebitrock/acme-love/compare/v3.14.0...v3.15.0) (2026-11-30)

### Features

- **errors:** typed errors instead of bare Error in the library ([da4acb9](https://github.com/thebitrock/acme-love/commit/da4acb96f59a64d5c5bd1db68718ab999d1723f5)), closes [#146](https://github.com/thebitrock/acme-love/issues/146)

## [3.14.0](https://github.com/thebitrock/acme-love/compare/v3.13.0...v3.14.0) (2026-11-30)

### Features

- **core:** AbortSignal cancels requests in flight and retry waits ([1e00739](https://github.com/thebitrock/acme-love/commit/1e00739b5bd11aabeef6a384b3c0093a776f9520)), closes [#147](https://github.com/thebitrock/acme-love/issues/147)

## [3.13.0](https://github.com/thebitrock/acme-love/compare/v3.12.11...v3.13.0) (2026-11-30)

### Features

- **cli:** read EAB credentials from ACME_EAB_KID and ACME_EAB_HMAC_KEY ([6d38e07](https://github.com/thebitrock/acme-love/commit/6d38e0780a1373cb132a0a6fa302b37e0bf5da2e)), closes [#142](https://github.com/thebitrock/acme-love/issues/142)

## [3.12.11](https://github.com/thebitrock/acme-love/compare/v3.12.10...v3.12.11) (2026-11-30)

### Bug Fixes

- **challenges:** DNS-01 pre-check follows a CNAME-delegated _acme-challenge ([9222c21](https://github.com/thebitrock/acme-love/commit/9222c21a0e708872f348c1dfed92753882eeaec2)), closes [#131](https://github.com/thebitrock/acme-love/issues/131)

## [3.12.10](https://github.com/thebitrock/acme-love/compare/v3.12.9...v3.12.10) (2026-11-30)

### Bug Fixes

- **cli:** write the certificate, key and account key file atomically ([ab07109](https://github.com/thebitrock/acme-love/commit/ab071098911ea7160d86ae680dcbc3134190f23a)), closes [#134](https://github.com/thebitrock/acme-love/issues/134)

## [3.12.9](https://github.com/thebitrock/acme-love/compare/v3.12.8...v3.12.9) (2026-11-30)

### Bug Fixes

- **cli:** no CA menu under --yes, --json or without a terminal ([a7b8964](https://github.com/thebitrock/acme-love/commit/a7b89642706f800be0c440da57feb54fbff3e83b)), closes [#129](https://github.com/thebitrock/acme-love/issues/129)

## [3.12.8](https://github.com/thebitrock/acme-love/compare/v3.12.7...v3.12.8) (2026-11-30)

### Bug Fixes

- **cli:** hook output and local check failures keep the --json and exit-code contract ([aae97fd](https://github.com/thebitrock/acme-love/commit/aae97fd6e8ff499c5e1a78b16dc2c698b9f6c068)), closes [#138](https://github.com/thebitrock/acme-love/issues/138)

## [3.12.7](https://github.com/thebitrock/acme-love/compare/v3.12.6...v3.12.7) (2026-11-30)

### Bug Fixes

- **cli:** renew orders again without replaces after alreadyReplaced ([1692833](https://github.com/thebitrock/acme-love/commit/1692833ff2acb77e16fab030c4e67a7154baf0a8)), closes [#139](https://github.com/thebitrock/acme-love/issues/139)

## [3.12.6](https://github.com/thebitrock/acme-love/compare/v3.12.5...v3.12.6) (2026-11-30)

### Bug Fixes

- **challenges:** HTTP-01 pre-check follows redirects and accepts IPv6 URLs ([70a3ccb](https://github.com/thebitrock/acme-love/commit/70a3ccb6e0faa1f433469e637f6f88b02e3c0456)), closes [#133](https://github.com/thebitrock/acme-love/issues/133)

## [3.12.5](https://github.com/thebitrock/acme-love/compare/v3.12.4...v3.12.5) (2026-11-30)

### Bug Fixes

- **managers:** nonce refill serves every queued waiter ([6f9c110](https://github.com/thebitrock/acme-love/commit/6f9c110a34b5c1c02325671ce040c5136bb769d5)), closes [#136](https://github.com/thebitrock/acme-love/issues/136)

## [3.12.4](https://github.com/thebitrock/acme-love/compare/v3.12.3...v3.12.4) (2026-11-30)

### Bug Fixes

- **errors:** tolerate malformed problem documents and JSON bodies ([36f8735](https://github.com/thebitrock/acme-love/commit/36f873578c0f9faab9ba51e4845cf0fc391812cf)), closes [#135](https://github.com/thebitrock/acme-love/issues/135)

## [3.12.3](https://github.com/thebitrock/acme-love/compare/v3.12.2...v3.12.3) (2026-11-30)

### Bug Fixes

- **utils:** debug output goes to stderr and only acme-love DEBUG entries enable it ([5575b8d](https://github.com/thebitrock/acme-love/commit/5575b8d39026449847319b2bb84c9cec42f1df63)), closes [#137](https://github.com/thebitrock/acme-love/issues/137)

## [3.12.2](https://github.com/thebitrock/acme-love/compare/v3.12.1...v3.12.2) (2026-11-30)

### Bug Fixes

- **cli:** keep one account URL per CA in the account key file ([293c4c6](https://github.com/thebitrock/acme-love/commit/293c4c63556ba0e593b694b6d35d89c4bd4b949e)), closes [#128](https://github.com/thebitrock/acme-love/issues/128)

## [3.12.1](https://github.com/thebitrock/acme-love/compare/v3.12.0...v3.12.1) (2026-11-30)

### Bug Fixes

- **cli:** renew writes back to --cert and keeps IP names ([aeee26b](https://github.com/thebitrock/acme-love/commit/aeee26b0c58ada76d9a12ece60b64a058c36104a)), closes [#127](https://github.com/thebitrock/acme-love/issues/127)

## [3.12.0](https://github.com/thebitrock/acme-love/compare/v3.11.0...v3.12.0) (2026-11-30)

### Features

- **challenges:** dns-persist-01 (draft-ietf-acme-dns-persist-01) ([e875998](https://github.com/thebitrock/acme-love/commit/e875998d661f8fabaa9f57a3eff20d206afaac30)), closes [#122](https://github.com/thebitrock/acme-love/issues/122)

## [3.11.0](https://github.com/thebitrock/acme-love/compare/v3.10.0...v3.11.0) (2026-11-30)

### Features

- **cli:** account show / update / rollover / deactivate, revoke --key-file ([13aa6c4](https://github.com/thebitrock/acme-love/commit/13aa6c4bfd4aac377033c788287b7c002631915e)), closes [#119](https://github.com/thebitrock/acme-love/issues/119)

## [3.10.0](https://github.com/thebitrock/acme-love/compare/v3.9.0...v3.10.0) (2026-11-30)

### Features

- **challenges:** TLS-ALPN-01 and a public solveChallenge for any type ([2fd6e2b](https://github.com/thebitrock/acme-love/commit/2fd6e2b7c327f7d1b2418a8c6a41603a8a3fb6ee)), closes [#39](https://github.com/thebitrock/acme-love/issues/39)

## [3.9.0](https://github.com/thebitrock/acme-love/compare/v3.8.0...v3.9.0) (2026-11-30)

### Features

- **core:** alternate certificate chains and certificate inspection ([cac33c3](https://github.com/thebitrock/acme-love/commit/cac33c3150c46e7629ca4d308057d5fb2e4330b0)), closes [#38](https://github.com/thebitrock/acme-love/issues/38)

## [3.8.0](https://github.com/thebitrock/acme-love/compare/v3.7.0...v3.8.0) (2026-11-30)

### Features

- **core:** account management: key rollover, deactivation, contact update, lookup by key ([570d68f](https://github.com/thebitrock/acme-love/commit/570d68f5e949962bcaf1e871994769fe5ba2706c)), closes [#37](https://github.com/thebitrock/acme-love/issues/37)

## [3.7.0](https://github.com/thebitrock/acme-love/compare/v3.6.0...v3.7.0) (2026-11-30)

### Features

- **core:** IP identifiers (RFC 8738), IDN normalisation, notBefore/notAfter ([f8b2426](https://github.com/thebitrock/acme-love/commit/f8b2426c0cdffbde653509058ee3e351f0135a31)), closes [#36](https://github.com/thebitrock/acme-love/issues/36)

## [3.6.0](https://github.com/thebitrock/acme-love/compare/v3.5.0...v3.6.0) (2026-11-30)

### Features

- **cli:** --provider/--env presets, --json output, exit codes, --cert-file/--key-file ([a1d02e2](https://github.com/thebitrock/acme-love/commit/a1d02e26d025a3f4282cd28ec413dafc6bc8ccbf)), closes [#113](https://github.com/thebitrock/acme-love/issues/113)

## [3.5.0](https://github.com/thebitrock/acme-love/compare/v3.4.0...v3.5.0) (2026-11-30)

### Features

- **cli:** renew, revoke and status commands ([25e97b8](https://github.com/thebitrock/acme-love/commit/25e97b8d8ff740309cf66c5a2056f7ef1c4c87dc)), closes [#112](https://github.com/thebitrock/acme-love/issues/112)

## [3.4.0](https://github.com/thebitrock/acme-love/compare/v3.3.0...v3.4.0) (2026-11-30)

### Features

- **cli:** several domains, non-interactive hooks, safe wildcard file names ([9f5fab8](https://github.com/thebitrock/acme-love/commit/9f5fab8565afe7ff1e5bbc83b20cc1accff57a88)), closes [#112](https://github.com/thebitrock/acme-love/issues/112) [#113](https://github.com/thebitrock/acme-love/issues/113) [#41](https://github.com/thebitrock/acme-love/issues/41)

## [3.3.0](https://github.com/thebitrock/acme-love/compare/v3.2.0...v3.3.0) (2026-11-30)

### Features

- **core:** one-call obtainCertificate() API ([9e8070d](https://github.com/thebitrock/acme-love/commit/9e8070d2d4609ecedfea142daf71b32568552381)), closes [PKCS#8](https://github.com/thebitrock/PKCS/issues/8) [#38](https://github.com/thebitrock/acme-love/issues/38) [#40](https://github.com/thebitrock/acme-love/issues/40)

## [3.2.0](https://github.com/thebitrock/acme-love/compare/v3.1.0...v3.2.0) (2026-11-30)

### Features

- **core:** ACME profiles — read meta.profiles and select a profile in newOrder ([4c677b4](https://github.com/thebitrock/acme-love/commit/4c677b4146dc2f574f778b928aa00d7e96fbf308)), closes [#35](https://github.com/thebitrock/acme-love/issues/35)

## [3.1.0](https://github.com/thebitrock/acme-love/compare/v3.0.0...v3.1.0) (2026-11-30)

### Features

- **core:** ACME Renewal Information (ARI, RFC 9773) ([a68af09](https://github.com/thebitrock/acme-love/commit/a68af09b610781b7bcd6beee5552b9ff27b0e2f9)), closes [#34](https://github.com/thebitrock/acme-love/issues/34)

## [3.0.0](https://github.com/thebitrock/acme-love/compare/v2.9.2...v3.0.0) (2026-11-30)

### ⚠ BREAKING CHANGES

- **deps:** engines.node is now >=22.19.0 (required by undici 8).
- **core:** - finalize(order, csr): a plain string CSR no longer type-checks; pass
  createAcmeCsr().derBase64Url or asBase64Url(csr).

* register().account and getAccount() are AcmeAccountObject; code that
  indexed Record<string, unknown> with other keys needs a cast.
* downloadCertificate() rejects a response that is not a PEM certificate
  chain (OrderError) instead of returning it.
* AcmeChallengeSolver.resolveAuthorization is removed, and overriding
  AcmeAccount.getAuthorization() no longer changes what the solve loop
  reads; override AcmeChallengeSolver.getAuthorization() instead.
* Assigning a plain string to a variable typed with these results
  still works (branded types are strings); the reverse needs the as*()
  helpers.

- removed exports and their replacements:

* ACMEOrder, ACMEChallenge, ACMEAuthorization types -> AcmeOrder,
  AcmeChallenge, AcmeAuthorization.
* directory (namespace and object), directories, letsencrypt -> provider
  (provider.letsencrypt for the old letsencrypt).
* provider.buypass -> none (Buypass ended its ACME service in 2025).
* AcmeClient.getDefaultNonce() -> none; it returned a NonceManager no
  request used. Pass nonce options to AcmeClient or AcmeAccount instead,
  or build a NonceManager yourself.
* AcmeAccountOptions._signer, _orders, _challenges -> none (test-only).

- these exports are removed. MiddlewarePipeline,
  createDefaultPipeline, timingMiddleware, loggingMiddleware,
  statusValidationMiddleware, userAgentMiddleware, rateLimitMiddleware,
  acmeMiddleware and the Middleware/RequestContext/ResponseContext types
  have no replacement: wrap AcmeHttpClient or the fetch passed to
  NonceManager instead. JoseAcmeSigner and AcmeSigner: use
  AcmeRequestSigner (signedPost, keyAuthorization,
  createExternalAccountBindingJws). The dist/lib/demo.js, example.js and
  compat-test.js files and their exports are gone.
- Node.js 22 or newer is required; stay on acme-love 2.x
  for Node 20. AcmeCryptoKeyPair.publicKey/privateKey are typed as Node's
  webcrypto.CryptoKey instead of @peculiar/webcrypto's CryptoKey (same
  runtime objects; only code that imported the @peculiar type needs a
  change).
- **core:** RateLimiter, RateLimiterOptions and RateLimitError are
  removed, with the legacy getRateLimitStatus / clearRateLimit /
  getKnownEndpoints / getStatus methods. NonceManagerOptions.rateLimiter is
  replaced by NonceManagerOptions.retry (Partial<RetryConfig>): pass
  { maxRetries, baseDelayMs, maxDelayMs } there. When newNonce retries run
  out the last error is thrown (message "newNonce failed: HTTP 429", with
  statusCode and headers) instead of RateLimitError. The client no longer
  spaces newNonce requests 100 ms apart. The acme-love:ratelimit debug
  namespace is gone; retries log under acme-love:http.

### Features

- **core:** opt-in wait-and-retry for rate-limited requests; withRetry is the only retry mechanism ([89e4ba3](https://github.com/thebitrock/acme-love/commit/89e4ba3c0c54d3c3c316db30188d01fa274f4bd5)), closes [#57](https://github.com/thebitrock/acme-love/issues/57)

### Miscellaneous Chores

- **deps:** upgrade runtime and CLI dependencies to current majors ([919ce63](https://github.com/thebitrock/acme-love/commit/919ce63ffb4cef5dc6c6c37389aa36949ce17e70))
- drop Node.js 20, require Node 22+, remove os/cpu restrictions ([17b0660](https://github.com/thebitrock/acme-love/commit/17b06604dd50e339b711afd52f20779282d071f2)), closes [#25](https://github.com/thebitrock/acme-love/issues/25)

### Code Refactoring

- **core:** branded types in core signatures, typed account objects, directory renewalInfo and profiles ([6a3abe3](https://github.com/thebitrock/acme-love/commit/6a3abe33a281b6e86d855d176f4bc8b22154a1f1)), closes [#82](https://github.com/thebitrock/acme-love/issues/82)
- remove dead code, demo files and unused exports from the package ([5d6ca0a](https://github.com/thebitrock/acme-love/commit/5d6ca0a336cda590f85d6ef24d37f72a6ebbb306)), closes [#27](https://github.com/thebitrock/acme-love/issues/27)
- remove duplicate status constants, legacy aliases, test-only options and the unused client NonceManager ([e005f95](https://github.com/thebitrock/acme-love/commit/e005f956145a98906a67c2fb832768fd3e5f5ebf)), closes [#70](https://github.com/thebitrock/acme-love/issues/70)

## [2.9.2](https://github.com/thebitrock/acme-love/compare/v2.9.1...v2.9.2) (2026-11-29)

### Bug Fixes

- **cli:** reject a cert domain that is not a DNS name before using it as a file name ([a3c47bb](https://github.com/thebitrock/acme-love/commit/a3c47bbc671b6c587ae40bed52903e932494acd7)), closes [#97](https://github.com/thebitrock/acme-love/issues/97)

## [2.9.1](https://github.com/thebitrock/acme-love/compare/v2.9.0...v2.9.1) (2026-11-29)

### Bug Fixes

- **pkg:** put types first in the exports map and drop dead package files ([9661aa2](https://github.com/thebitrock/acme-love/commit/9661aa2d0d482ade00e2492f6ac8b7ebdcda9974)), closes [#32](https://github.com/thebitrock/acme-love/issues/32)

## [2.9.0](https://github.com/thebitrock/acme-love/compare/v2.8.2...v2.9.0) (2026-11-29)

### Features

- **core:** AbortSignal for waitOrder and challenge solving; retry idempotent reads ([f182506](https://github.com/thebitrock/acme-love/commit/f1825066614217927390614317bcba77e1537541)), closes [#72](https://github.com/thebitrock/acme-love/issues/72)

## [2.8.2](https://github.com/thebitrock/acme-love/compare/v2.8.1...v2.8.2) (2026-11-29)

### Bug Fixes

- **managers:** validate Replay-Nonce from responses and keep nonces out of debug logs ([a50bd00](https://github.com/thebitrock/acme-love/commit/a50bd00be8116fdbb378345cd076eb483935b3e2)), closes [#55](https://github.com/thebitrock/acme-love/issues/55)

## [2.8.1](https://github.com/thebitrock/acme-love/compare/v2.8.0...v2.8.1) (2026-11-29)

### Bug Fixes

- **errors:** keep the HTTP status and a body excerpt for non-problem error responses ([727ff43](https://github.com/thebitrock/acme-love/commit/727ff4345428a013d50d955125e2142c1bb691fd)), closes [#72](https://github.com/thebitrock/acme-love/issues/72)

## [2.8.0](https://github.com/thebitrock/acme-love/compare/v2.7.6...v2.8.0) (2026-11-29)

### Features

- **core:** polling options, setAllFirst and cleanup for challenge solving ([513d2ba](https://github.com/thebitrock/acme-love/commit/513d2ba15ef9108e6c1f1453f69a7f07b88681ae)), closes [#80](https://github.com/thebitrock/acme-love/issues/80)

## [2.7.6](https://github.com/thebitrock/acme-love/compare/v2.7.5...v2.7.6) (2026-11-29)

### Bug Fixes

- **crypto:** SAN-only CSR when the first name is longer than 64 characters ([066257f](https://github.com/thebitrock/acme-love/commit/066257fe862f336ed1f1d51fb1963d4829e5e1d4)), closes [#81](https://github.com/thebitrock/acme-love/issues/81)

## [2.7.5](https://github.com/thebitrock/acme-love/compare/v2.7.4...v2.7.5) (2026-11-29)

### Bug Fixes

- **crypto:** type generateKeyPair() result with a required private key ([960496c](https://github.com/thebitrock/acme-love/commit/960496cc761d2c7d58b738876b9981f2f8c8bab5)), closes [#49](https://github.com/thebitrock/acme-love/issues/49) [#78](https://github.com/thebitrock/acme-love/issues/78)

## [2.7.4](https://github.com/thebitrock/acme-love/compare/v2.7.3...v2.7.4) (2026-11-29)

### Bug Fixes

- **core:** honour Retry-After when polling orders; deduplicate response handling ([b8cbdc8](https://github.com/thebitrock/acme-love/commit/b8cbdc8f37b2b84acd7e7fdebf897d50de345bb4)), closes [#82](https://github.com/thebitrock/acme-love/issues/82) [#29](https://github.com/thebitrock/acme-love/issues/29) [#80](https://github.com/thebitrock/acme-love/issues/80) [#81](https://github.com/thebitrock/acme-love/issues/81) [#29](https://github.com/thebitrock/acme-love/issues/29)

## [2.7.3](https://github.com/thebitrock/acme-love/compare/v2.7.2...v2.7.3) (2026-11-29)

### Bug Fixes

- **core:** parse PEM without backtracking regexes ([5e63ab6](https://github.com/thebitrock/acme-love/commit/5e63ab6ca3692695a516f6e3284a00c85887aa9d)), closes [#76](https://github.com/thebitrock/acme-love/issues/76) [#75](https://github.com/thebitrock/acme-love/issues/75)

## [2.7.2](https://github.com/thebitrock/acme-love/compare/v2.7.1...v2.7.2) (2026-11-29)

### Bug Fixes

- **core:** revokeCertificate() uses only the leaf of a PEM chain ([1487a2f](https://github.com/thebitrock/acme-love/commit/1487a2f4f6139dbfb375bcd6f8655ea5d8b6bb32)), closes [#31](https://github.com/thebitrock/acme-love/issues/31) [#75](https://github.com/thebitrock/acme-love/issues/75)

## [2.7.1](https://github.com/thebitrock/acme-love/compare/v2.7.0...v2.7.1) (2026-11-29)

### Bug Fixes

- **transport:** call the dispatcher directly so undici 8 Agents work as http.dispatcher ([545e1b7](https://github.com/thebitrock/acme-love/commit/545e1b75f6eb87db6a009392ab692ff9a69daa34))

## [2.7.0](https://github.com/thebitrock/acme-love/compare/v2.6.10...v2.7.0) (2026-11-29)

### Features

- **transport:** custom dispatcher and timeouts, real body size limit, directory validation ([819d62f](https://github.com/thebitrock/acme-love/commit/819d62fcab6c55ec248019869e6042eb103b2b88)), closes [#28](https://github.com/thebitrock/acme-love/issues/28)

## [2.6.10](https://github.com/thebitrock/acme-love/compare/v2.6.9...v2.6.10) (2026-11-29)

### Bug Fixes

- **core:** sign with the JWS alg that matches an RSA key's hash ([44ae1a5](https://github.com/thebitrock/acme-love/commit/44ae1a5f9c0f6ac4c219077fd0491657fe5c8303)), closes [#53](https://github.com/thebitrock/acme-love/issues/53)

## [2.6.9](https://github.com/thebitrock/acme-love/compare/v2.6.8...v2.6.9) (2026-11-29)

### Bug Fixes

- **directory:** deprecate the Buypass preset; drop it from the CLI and docs ([d775df2](https://github.com/thebitrock/acme-love/commit/d775df2cbe0ca31a5d4a6766e6436750cdc7e5b3)), closes [#19](https://github.com/thebitrock/acme-love/issues/19)

## [2.6.8](https://github.com/thebitrock/acme-love/compare/v2.6.7...v2.6.8) (2026-11-29)

### Bug Fixes

- **core:** send externalAccountBinding as a flattened JWS object ([7e3b496](https://github.com/thebitrock/acme-love/commit/7e3b496962c0987dd70ee54cc6f6cb05b4ef5655)), closes [#21](https://github.com/thebitrock/acme-love/issues/21)

## [2.6.7](https://github.com/thebitrock/acme-love/compare/v2.6.6...v2.6.7) (2026-11-29)

### Bug Fixes

- **managers:** consistent Retry-After handling; RateLimitedError reads the header ([4781683](https://github.com/thebitrock/acme-love/commit/4781683346473f172d9b285581ee484803f21d48)), closes [#20](https://github.com/thebitrock/acme-love/issues/20)

## [2.6.6](https://github.com/thebitrock/acme-love/compare/v2.6.5...v2.6.6) (2026-11-29)

### Bug Fixes

- **managers:** NonceManager.clear()/clearNamespace() reject pending waiters ([a17bba4](https://github.com/thebitrock/acme-love/commit/a17bba4223d91a7a6a3aebe52d91492931f63bf6)), closes [#18](https://github.com/thebitrock/acme-love/issues/18)

## [2.6.5](https://github.com/thebitrock/acme-love/compare/v2.6.4...v2.6.5) (2026-11-29)

### Bug Fixes

- **cli:** reuse account keys of every supported algorithm ([c191633](https://github.com/thebitrock/acme-love/commit/c1916338014cbb6fe04d36316989ed3437f804e3)), closes [#17](https://github.com/thebitrock/acme-love/issues/17)

## [2.6.4](https://github.com/thebitrock/acme-love/compare/v2.6.3...v2.6.4) (2026-11-29)

### Bug Fixes

- **utils:** User-Agent reports the real package version ([c6cfb1a](https://github.com/thebitrock/acme-love/commit/c6cfb1a75d3ba6556bb717ccd0e3e7c3fba64afa)), closes [#16](https://github.com/thebitrock/acme-love/issues/16)

## [2.6.3](https://github.com/thebitrock/acme-love/compare/v2.6.2...v2.6.3) (2026-11-29)

### Bug Fixes

- **core:** waitOrder fails fast on invalid orders with the server's error ([ad752e0](https://github.com/thebitrock/acme-love/commit/ad752e08d2599c26d77d4250aceb35915a8ec80c)), closes [#15](https://github.com/thebitrock/acme-love/issues/15)

## [2.6.2](https://github.com/thebitrock/acme-love/compare/v2.6.1...v2.6.2) (2026-11-29)

### Bug Fixes

- **core:** waitOrder keeps polling the order URL after the first poll ([deccb42](https://github.com/thebitrock/acme-love/commit/deccb425915dca98fcdb2c87289c77d6d410897e)), closes [#14](https://github.com/thebitrock/acme-love/issues/14)

## [2.6.1](https://github.com/thebitrock/acme-love/compare/v2.6.0...v2.6.1) (2026-11-29)

### Bug Fixes

- **deps:** apply npm audit fixes and in-range updates; require undici ^7.30.2 ([aea69fd](https://github.com/thebitrock/acme-love/commit/aea69fdffa7218ea1e84a31ab5f6d592c76c619a))

## [2.6.0](https://github.com/thebitrock/acme-love/compare/v2.5.0...v2.6.0) (2026-04-05)

### Features

- enforce architectural boundaries and strict typing for lib/ ([cad81ac](https://github.com/thebitrock/acme-love/commit/cad81aca1454e997db2dbc8fa20bc8d55604e39e))

## [2.5.0](https://github.com/thebitrock/acme-love/compare/v2.4.0...v2.5.0) (2026-04-04)

### Features

- implement certificate revocation (RFC 8555 Section 7.6) ([f37526f](https://github.com/thebitrock/acme-love/commit/f37526f65a4a0a69c5794211a846534aa1978cd0))

## [2.4.0](https://github.com/thebitrock/acme-love/compare/v2.3.3...v2.4.0) (2026-04-04)

### Features

- **ci:** add Codecov integration and replace static badges with dynamic ([659945f](https://github.com/thebitrock/acme-love/commit/659945f717484a2f7087e2e7dc92a190937f2bce))

### Bug Fixes

- **ci:** add Node.js 24.x (current) to test matrix, use major versions ([91ba538](https://github.com/thebitrock/acme-love/commit/91ba53854ba41e0ae1bfe5578bea55460dddd837))
- **ci:** overhaul CI workflow — split jobs, fix build, add coverage ([49209c8](https://github.com/thebitrock/acme-love/commit/49209c822b247d8d9380642a2efa64fdeca695fe))
- **deps:** update dependencies and fix 13 security vulnerabilities ([5f85a56](https://github.com/thebitrock/acme-love/commit/5f85a56b8b29dd36f42f7ffe319439a8933856ca))
- **deps:** upgrade semantic-release ecosystem to latest major ([257c5b6](https://github.com/thebitrock/acme-love/commit/257c5b66e9c2f23b4cffaaa7f2cf9177b030f26a))

## [2.3.3](https://github.com/thebitrock/acme-love/compare/v2.3.2...v2.3.3) (2026-04-04)

### Bug Fixes

- **security:** harden library against SSRF, path traversal, and key exposure vulnerabilities ([775ac88](https://github.com/thebitrock/acme-love/commit/775ac88d187e2cc5243a4bda26a877f9b111ee31))

## [2.3.2](https://github.com/thebitrock/acme-love/compare/v2.3.1...v2.3.2) (2026-02-01)

### Bug Fixes

- improve formatting in companion packages section of README ([15bbf3d](https://github.com/thebitrock/acme-love/commit/15bbf3d9f8c99de081805542c4a0ce78c0a2684f))

## [2.3.1](https://github.com/thebitrock/acme-love/compare/v2.3.0...v2.3.1) (2026-02-01)

### Bug Fixes

- improve formatting in comparison table of README ([6f42b61](https://github.com/thebitrock/acme-love/commit/6f42b61b41799cff1ff88ba18637fcd17f1bbfbb))

## [2.3.0](https://github.com/thebitrock/acme-love/compare/v2.2.1...v2.3.0) (2026-02-01)

### Features

- enhance README with detailed sections on TypeScript client, Let's Encrypt CLI, RFC 8555 compliance, and comparison with other ACME clients ([988a5a4](https://github.com/thebitrock/acme-love/commit/988a5a487f2bbdaf85caf61c5af2c217640c12a4))
- update package description and enhance keywords for better discoverability ([c0ef4e6](https://github.com/thebitrock/acme-love/commit/c0ef4e69001ef7adf7e2867cb47c7832cccfd3b7))
- update README and NPM-README with improved descriptions and formatting ([c65bbf7](https://github.com/thebitrock/acme-love/commit/c65bbf703c4ef3e9bf6f5551832024bb1b416173))

### Bug Fixes

- update build process and paths for production build ([e86099e](https://github.com/thebitrock/acme-love/commit/e86099e5cbe1d2b5e9598c24658f0dd223c05762))

## [2.2.1](https://github.com/thebitrock/acme-love/compare/v2.2.0...v2.2.1) (2026-01-31)

### Bug Fixes

- remove keyword ([4e19440](https://github.com/thebitrock/acme-love/commit/4e19440a63cf9ba05de4af0417f1b28a8568687b))

## [2.2.0](https://github.com/thebitrock/acme-love/compare/v2.1.0...v2.2.0) (2026-01-31)

### Features

- **release:** minor optimize npm package for SEO and discoverability (v2.1.1) ([cc793b0](https://github.com/thebitrock/acme-love/commit/cc793b09dad9987b6e1fe381b50e508c81b3d9f6))

## [2.1.1](https://github.com/thebitrock/acme-love/compare/v2.1.0...v2.1.1) (2026-01-31)

### Documentation

- **npm seo**: enhance npm registry discoverability with optimized keywords and metadata
- **badges**: add comprehensive badge suite to NPM-README including CI status, bundle size, and TypeScript version
- **security**: update SECURITY.md to reflect current version support (2.x.x)
- **package**: add funding and packageManager fields to package.json
- **docs**: add package size visibility and optimization information to NPM-README

### Improvements

- Reorganize keywords in package.json for improved npm search ranking
- Add 5 new badges to NPM-README.md (CI Status, GitHub Stars, Bundle Size, TypeScript, Provenance)
- Document package size metrics (91.6 kB packed, 407.4 kB unpacked)
- Update security policy version support table (2.x.x, 1.7.x, 1.6.x)

## [2.1.0](https://github.com/thebitrock/acme-love/compare/v2.0.0...v2.1.0) (2025-09-02)

### Features

- introduce modern ACME status handling with type safety and runtime validation ([64c7a95](https://github.com/thebitrock/acme-love/commit/64c7a9575566222530cc4c5f1e945afeea19cc33))

## [2.0.0](https://github.com/thebitrock/acme-love/compare/v1.7.0...v2.0.0) (2025-09-01)

### ⚠ BREAKING CHANGES

- RFC 8555

### Features

- API update ([621d1a6](https://github.com/thebitrock/acme-love/commit/621d1a69d9f675cb142e7bc2d0402fe031ce7acd))

### Bug Fixes

- improve comment formatting for clarity in rate limit avoidance tests ([54c3353](https://github.com/thebitrock/acme-love/commit/54c33532a9bdc074fba1d654d3f6017bd55b61e6))

## [1.7.1](https://github.com/thebitrock/acme-love/compare/v1.7.0...v1.7.1) (2025-09-01)

### Bug Fixes

- improve comment formatting for clarity in rate limit avoidance tests ([54c3353](https://github.com/thebitrock/acme-love/commit/54c33532a9bdc074fba1d654d3f6017bd55b61e6))

## [1.7.0](https://github.com/thebitrock/acme-love/compare/v1.6.3...v1.7.0) (2025-08-30)

### Features

- Update stress test results and reports for version 1.6.3 ([4f69c97](https://github.com/thebitrock/acme-love/commit/4f69c97c6d2ec5468ae5ee1b98ee08eda2fa46b4))

## [1.6.3](https://github.com/thebitrock/acme-love/compare/v1.6.2...v1.6.3) (2025-08-30)

### Bug Fixes

- add a blank line for better readability in README.md ([ea778b9](https://github.com/thebitrock/acme-love/commit/ea778b9e253195c42a610abee0fa190d5c09a3a5))
- update macOS version in CI workflow matrix ([95bef1f](https://github.com/thebitrock/acme-love/commit/95bef1ffbc99c3700836e1245cbc786fc478f065))
- update macOS version in CI workflow matrix from 16 to 15 ([400148c](https://github.com/thebitrock/acme-love/commit/400148cf330fcd19039e57b6e7b666bf2016ae09))

## [1.6.2](https://github.com/thebitrock/acme-love/compare/v1.6.1...v1.6.2) (2025-08-30)

### Bug Fixes

- ensure consistent removal of HTML tags in githubSlug function ([f855005](https://github.com/thebitrock/acme-love/commit/f8550055dacf714b5f067cfa97926bd3e9a5fcd1))

## [1.6.1](https://github.com/thebitrock/acme-love/compare/v1.6.0...v1.6.1) (2025-08-30)

### Bug Fixes

- Incomplete multi-character sanitization ([0fd16ae](https://github.com/thebitrock/acme-love/commit/0fd16ae76b4b9461eb132bdc0a91c8373f985f82))

## [1.6.0](https://github.com/thebitrock/acme-love/compare/v1.5.9...v1.6.0) (2025-08-30)

### Features

- Implement certificate issuance command with interactive prompts ([6873917](https://github.com/thebitrock/acme-love/commit/687391725413994ff8308d190c0912d836f3e862))

## [1.5.9](https://github.com/thebitrock/acme-love/compare/v1.5.8...v1.5.9) (2025-08-30)

### Bug Fixes

- enhance TOC generation script for improved slug handling and internal anchor validation ([c18069d](https://github.com/thebitrock/acme-love/commit/c18069dd5eb75306fb570ad389462928b7e89844))

## [1.5.8](https://github.com/thebitrock/acme-love/compare/v1.5.7...v1.5.8) (2025-08-30)

### Bug Fixes

- update waitOrder calls to accept order objects instead of URLs and improve error handling in challenge processing ([d3a1feb](https://github.com/thebitrock/acme-love/commit/d3a1febd9175b062726e60c116d10283fbf57c76))

## [1.5.7](https://github.com/thebitrock/acme-love/compare/v1.5.6...v1.5.7) (2025-08-29)

### Bug Fixes

- update CI workflow and configuration for semantic-release, add LF checkout for Windows, and adjust prettier ignore ([40a8e3d](https://github.com/thebitrock/acme-love/commit/40a8e3dfe2cf6db946899ff0969eee0664ac3730))
