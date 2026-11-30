/**
 * ACME Challenge Solver
 *
 * Handles authorization retrieval and challenge solving for DNS-01 and HTTP-01
 * validation methods per RFC 8555 Sections 7.5 and 8.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5
 * @see https://datatracker.ietf.org/doc/html/rfc8555#section-8
 */

import { isIP } from 'node:net';
import type { AcmeOrder, AcmeAuthorization, AcmeChallenge } from '../types/order.js';
import { createTlsAlpn01Certificate } from '../crypto/tls-alpn.js';
import {
  ORDER_STATUS,
  AUTHORIZATION_STATUS,
  CHALLENGE_STATUS,
  CHALLENGE_TYPE,
} from '../types/status.js';
import { createErrorFromProblem } from '../errors/factory.js';
import { expectStatus, postAsGet } from './response.js';
import { debugChallenge } from '../utils/debug.js';
import { AuthorizationError, ChallengeError } from '../errors/acme-operation-errors.js';
import type { AcmeRequestSigner } from './acme-request-signer.js';
import type { AcmeOrderManager, WaitOrderOptions } from './acme-order-manager.js';

/** Challenge preparation data passed to user callbacks */
export interface ChallengePreparation {
  target: string;
  value: string;
  additional?: Record<string, unknown>;
}

/** Options shared by {@link AcmeChallengeSolver.solveDns01} and `solveHttp01` */
export interface SolveChallengeOptions {
  /** Wait until the published record or file is visible to the CA */
  waitFor: (preparation: ChallengePreparation) => Promise<void>;
  /**
   * Remove the record or file. Called for every published challenge once the
   * order is ready or the solve failed. A failing cleanup is logged
   * (`DEBUG=acme-love:challenge`) and does not hide the solve result.
   */
  cleanup?: (preparation: ChallengePreparation) => Promise<void>;
  /**
   * Publish every challenge first, then wait for each, then respond to each,
   * so propagation is waited for once instead of once per name. Default
   * `false`: set → wait → respond per authorization. With `true`, the
   * callback must keep earlier values: a wildcard and its base name share
   * one `_acme-challenge` TXT name.
   */
  setAllFirst?: boolean;
  /** Polling of the order after the challenges were answered */
  poll?: WaitOrderOptions;
  /**
   * Cancel the solve: checked before each authorization, aborts the challenge
   * response and order poll requests in flight, and the waits between polls
   * and rate-limit retries. Rejects with `signal.reason`; `cleanup` still runs.
   */
  signal?: AbortSignal;
}

/** Options for {@link AcmeChallengeSolver.solveDns01} */
export interface SolveDns01Options extends SolveChallengeOptions {
  /** Publish the `_acme-challenge` TXT record (`target`) with `value` */
  setDns: (preparation: ChallengePreparation) => Promise<void>;
}

/** Options for {@link AcmeChallengeSolver.solveHttp01} */
export interface SolveHttp01Options extends SolveChallengeOptions {
  /** Serve `value` at the `target` URL (`/.well-known/acme-challenge/<token>`) */
  setHttp: (preparation: ChallengePreparation) => Promise<void>;
}

/** Options for {@link AcmeChallengeSolver.solveTlsAlpn01} */
export interface SolveTlsAlpn01Options extends SolveChallengeOptions {
  /**
   * Serve `additional.certificate` / `additional.privateKey` (PEM) on port 443
   * of `target` for TLS connections with ALPN `acme-tls/1`
   */
  setTls: (preparation: ChallengePreparation) => Promise<void>;
}

/** Options for {@link AcmeChallengeSolver.solveDnsPersist01} */
export interface SolveDnsPersist01Options extends SolveChallengeOptions {
  /**
   * Publish the `_validation-persist` TXT record (`target`) with `value`. The
   * record is meant to stay: leave `cleanup` out to reuse it for later orders.
   */
  setDns: (preparation: ChallengePreparation) => Promise<void>;
  /**
   * `'wildcard'` adds `policy=wildcard`, so the record also covers `*.name`
   * and subdomains. Always set for a wildcard authorization.
   */
  policy?: 'wildcard';
  /** Add `persistUntil`: the CA stops accepting the record after this time */
  persistUntil?: Date;
}

const DNS_NAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/** Options for {@link AcmeChallengeSolver.solveChallenge}: any challenge type */
export interface SolveCustomChallengeOptions extends SolveChallengeOptions {
  /** Challenge type to answer, for example a type this library does not know yet */
  challengeType: string;
  /** What to publish for one authorization, given its key authorization */
  prepareChallenge: (
    authorization: AcmeAuthorization,
    keyAuthorization: string,
    challenge: AcmeChallenge,
  ) => Promise<ChallengePreparation>;
  /** Publish the preparation */
  setChallenge: (preparation: ChallengePreparation) => Promise<void>;
}

/**
 * Check for challenge-level errors in an authorization response
 */
function throwIfChallengeErrors(authz: AcmeAuthorization): void {
  if (!authz.challenges) return;
  for (const challenge of authz.challenges) {
    if (challenge.error && challenge.status !== 'valid') {
      debugChallenge(
        'challenge error detected type=%s raw=%j',
        challenge.error.type,
        challenge.error,
      );
      const mapped = createErrorFromProblem(challenge.error);
      debugChallenge('mapped challenge error name=%s detail=%s', mapped.name, mapped.detail);
      throw mapped;
    }
    if (challenge.status === CHALLENGE_STATUS.INVALID) {
      throw ChallengeError.invalidWithoutDetail(challenge.type);
    }
  }
}

/**
 * Run `cleanup` for every published challenge. Failures are logged, not
 * thrown: a leftover record must not replace the result of the solve.
 */
async function cleanupAll(
  published: ChallengePreparation[],
  cleanup: (preparation: ChallengePreparation) => Promise<void>,
): Promise<void> {
  const results = await Promise.allSettled(published.map((preparation) => cleanup(preparation)));
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      debugChallenge('cleanup failed for %s: %s', published[i]?.target, String(result.reason));
    }
  });
}

/**
 * ACME Challenge Solver
 *
 * Manages authorization retrieval and challenge solving for all supported
 * validation methods.
 */
export class AcmeChallengeSolver {
  constructor(
    private readonly signer: AcmeRequestSigner,
    private readonly orderManager: AcmeOrderManager,
  ) {}

  /**
   * Get authorization details for a domain
   *
   * @param authzUrl - URL of the authorization resource
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5
   */
  public async getAuthorization(authzUrl: string): Promise<AcmeAuthorization> {
    return postAsGet<AcmeAuthorization>(this.signer, authzUrl);
  }

  /**
   * Get challenge details
   *
   * @param challengeUrl - URL of the challenge resource
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5.1
   */
  public async getChallenge(challengeUrl: string): Promise<AcmeChallenge> {
    return postAsGet<AcmeChallenge>(this.signer, challengeUrl);
  }

  /**
   * Accept and start challenge validation
   *
   * @param challengeUrl - URL of the challenge to accept
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5.1
   */
  public async acceptChallenge(challengeUrl: string): Promise<AcmeChallenge> {
    return expectStatus(await this.signer.signedPost(challengeUrl, {})).body as AcmeChallenge;
  }

  /**
   * Solve DNS-01 challenge for all authorizations in an order
   *
   * @param order - Order object containing authorizations to validate
   * @param opts - See {@link SolveDns01Options}
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-8.4
   */
  public async solveDns01(order: AcmeOrder, opts: SolveDns01Options): Promise<AcmeOrder> {
    return this.solveChallenge(order, {
      challengeType: CHALLENGE_TYPE.DNS_01,
      prepareChallenge: async (
        authorization: AcmeAuthorization,
        keyAuth: string,
        _challenge: AcmeChallenge,
      ) => {
        const { createHash } = await import('crypto');
        const txtValue = createHash('sha256').update(keyAuth).digest('base64url');
        // RFC 8555 §7.1.4: a wildcard authorization carries the base name; strip a
        // leaked `*.` anyway so the record is never `_acme-challenge.*.example.com`
        const fqdn = `_acme-challenge.${authorization.identifier.value.replace(/^\*\./, '')}`;
        return { target: fqdn, value: txtValue };
      },
      ...opts,
      setChallenge: opts.setDns,
    });
  }

  /**
   * Solve HTTP-01 challenge for all authorizations in an order
   *
   * @param order - Order object containing authorizations to validate
   * @param opts.setHttp - Callback to provision HTTP challenge files
   * @param opts.waitFor - Callback to wait for HTTP server setup
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-8.3
   */
  public async solveHttp01(order: AcmeOrder, opts: SolveHttp01Options): Promise<AcmeOrder> {
    return this.solveChallenge(order, {
      challengeType: CHALLENGE_TYPE.HTTP_01,
      prepareChallenge: async (
        authorization: AcmeAuthorization,
        keyAuth: string,
        challenge: AcmeChallenge,
      ) => {
        // RFC 8738 §6 / RFC 3986 §3.2.2: an IPv6 literal goes in brackets
        const { value } = authorization.identifier;
        const host = isIP(value) === 6 ? `[${value}]` : value;
        const url = `http://${host}/.well-known/acme-challenge/${challenge.token}`;
        return { target: url, value: keyAuth, additional: { token: challenge.token } };
      },
      ...opts,
      setChallenge: opts.setHttp,
    });
  }

  /**
   * Solve TLS-ALPN-01 for all authorizations in an order. The only type that
   * validates an IP identifier on port 443. The preparation's `additional`
   * holds the validation `certificate` and `privateKey` (PEM).
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8737#section-3
   */
  public async solveTlsAlpn01(order: AcmeOrder, opts: SolveTlsAlpn01Options): Promise<AcmeOrder> {
    return this.solveChallenge(order, {
      challengeType: CHALLENGE_TYPE.TLS_ALPN_01,
      prepareChallenge: async (authorization, keyAuth) => {
        const { identifier } = authorization;
        const cert = await createTlsAlpn01Certificate(identifier, keyAuth);
        return { target: identifier.value, value: keyAuth, additional: { ...cert } };
      },
      ...opts,
      setChallenge: opts.setTls,
    });
  }

  /**
   * Solve dns-persist-01 for all authorizations in an order: a TXT record at
   * `_validation-persist.<name>` that names the CA and the account. Follows
   * draft-ietf-acme-dns-persist-01, as served by Google Trust Services and
   * Pebble. The preparation's `additional` holds `issuerDomainName` and
   * `accountUri`.
   *
   * @see https://datatracker.ietf.org/doc/html/draft-ietf-acme-dns-persist-01#section-3
   */
  public async solveDnsPersist01(
    order: AcmeOrder,
    opts: SolveDnsPersist01Options,
  ): Promise<AcmeOrder> {
    const type = CHALLENGE_TYPE.DNS_PERSIST_01;
    return this.solveChallenge(order, {
      challengeType: type,
      prepareChallenge: async (authorization, _keyAuth, challenge) => {
        // Server data goes into DNS: accept only a plain host name
        // draft-01 field name; draft-02+ renamed it
        const issuer = (challenge['issuer-domain-names'] ?? challenge.issuerDomainNames)?.[0];
        if (issuer === undefined || !DNS_NAME.test(issuer)) {
          throw ChallengeError.malformed(type, 'no valid issuer-domain-names');
        }
        // Bind the record to our own account, not to a URL the server sends
        // (Google Trust Services leaves `accounturi` out)
        const accountUri = this.signer.kid;
        if (challenge.accounturi !== undefined && challenge.accounturi !== accountUri) {
          throw ChallengeError.malformed(type, 'accounturi is not this account');
        }
        const params = [issuer, `accounturi=${accountUri}`];
        if (opts.policy === 'wildcard' || authorization.wildcard) params.push('policy=wildcard');
        if (opts.persistUntil) {
          params.push(`persistUntil=${Math.floor(opts.persistUntil.getTime() / 1000)}`);
        }
        const name = authorization.identifier.value.replace(/^\*\./, '');
        return {
          target: `_validation-persist.${name}`,
          value: params.join('; '),
          additional: { issuerDomainName: issuer, accountUri },
        };
      },
      ...opts,
      setChallenge: opts.setDns,
    });
  }

  /**
   * Answer any challenge type through the same flow as `solveDns01`: pick the
   * challenge of `challengeType` in each authorization, publish what
   * `prepareChallenge` returns, wait, respond, poll the order, clean up.
   *
   * @see https://datatracker.ietf.org/doc/html/rfc8555#section-7.5.1
   */
  public async solveChallenge(
    order: AcmeOrder,
    opts: SolveCustomChallengeOptions,
  ): Promise<AcmeOrder> {
    const published: ChallengePreparation[] = [];
    try {
      return await this.answerChallenges(order, opts, published);
    } finally {
      if (opts.cleanup) {
        await cleanupAll(published, opts.cleanup);
      }
    }
  }

  private async answerChallenges(
    order: AcmeOrder,
    opts: SolveCustomChallengeOptions,
    published: ChallengePreparation[],
  ): Promise<AcmeOrder> {
    const deferred: { challenge: AcmeChallenge; preparation: ChallengePreparation }[] = [];

    for (const authzUrl of order.authorizations || []) {
      opts.signal?.throwIfAborted();
      const authorization = await this.getAuthorization(authzUrl);

      throwIfChallengeErrors(authorization);

      if (authorization.status === AUTHORIZATION_STATUS.VALID) {
        continue;
      }
      if (authorization.status === AUTHORIZATION_STATUS.INVALID) {
        throw AuthorizationError.invalid(authorization.identifier.value);
      }
      if (authorization.status === AUTHORIZATION_STATUS.DEACTIVATED) {
        throw AuthorizationError.deactivated(authorization.identifier.value);
      }
      if (authorization.status === AUTHORIZATION_STATUS.EXPIRED) {
        throw AuthorizationError.expired(authorization.identifier.value);
      }
      if (authorization.status === AUTHORIZATION_STATUS.REVOKED) {
        throw AuthorizationError.revoked(authorization.identifier.value);
      }

      const challenge = authorization.challenges?.find((ch) => ch.type === opts.challengeType);
      if (!challenge) {
        throw ChallengeError.notFound(opts.challengeType, authorization.identifier.value);
      }

      if (challenge.status === CHALLENGE_STATUS.VALID) {
        continue;
      }
      if (challenge.status === CHALLENGE_STATUS.INVALID) {
        throw ChallengeError.invalid(opts.challengeType, authorization.identifier.value);
      }
      if (challenge.status === CHALLENGE_STATUS.PROCESSING) {
        continue;
      }

      // dns-persist-01 has no token and so no key authorization
      let keyAuth = '';
      if (opts.challengeType !== CHALLENGE_TYPE.DNS_PERSIST_01) {
        // RFC 8555 Section 8.1: token must be base64url characters only
        const token: string | undefined = challenge.token;
        if (token === undefined || !/^[A-Za-z0-9_-]+$/.test(token)) {
          throw ChallengeError.invalidToken(String(token));
        }
        keyAuth = await this.signer.keyAuthorization(token);
      }
      const preparation = await opts.prepareChallenge(authorization, keyAuth, challenge);

      await opts.setChallenge(preparation);
      published.push(preparation);
      if (opts.setAllFirst) {
        deferred.push({ challenge, preparation });
        continue;
      }
      await opts.waitFor(preparation);
      opts.signal?.throwIfAborted();
      await this.completeChallenge(challenge, opts.signal);
    }

    for (const { preparation } of deferred) {
      await opts.waitFor(preparation);
    }
    for (const { challenge } of deferred) {
      opts.signal?.throwIfAborted();
      await this.completeChallenge(challenge);
    }

    return await this.orderManager.waitOrder(order, [ORDER_STATUS.READY, ORDER_STATUS.VALID], {
      ...opts.poll,
      ...(opts.signal !== undefined && { signal: opts.signal }),
    });
  }

  /**
   * Complete a specific challenge by notifying the ACME server
   */
  private async completeChallenge(challenge: AcmeChallenge, signal?: AbortSignal): Promise<void> {
    if (challenge.status === CHALLENGE_STATUS.VALID) {
      return;
    }

    expectStatus(
      await this.signer.signedPost(challenge.url, {}, { ...(signal !== undefined && { signal }) }),
    );
  }
}
