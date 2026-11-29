import { AcmeAccount, type AcmeAccountOptions } from '../../src/lib/core/acme-account.js';
import type { AcmeClient } from '../../src/lib/core/acme-client.js';
import type { AccountKeys, AcmeRequestSigner } from '../../src/lib/core/acme-request-signer.js';
import { AcmeOrderManager } from '../../src/lib/core/acme-order-manager.js';
import { AcmeChallengeSolver } from '../../src/lib/core/acme-challenge-solver.js';

/**
 * An AcmeAccount whose collaborators are replaced after construction, so tests
 * need no injection points in the public AcmeAccountOptions (#70). Missing
 * parts are built on top of the given signer, as the constructor does.
 */
export function accountWith(
  client: AcmeClient,
  keys: AccountKeys,
  opts: AcmeAccountOptions,
  parts: { signer: AcmeRequestSigner; orders?: AcmeOrderManager; challenges?: AcmeChallengeSolver },
): AcmeAccount {
  const account = new AcmeAccount(client, keys, opts);
  const orders = parts.orders ?? new AcmeOrderManager(parts.signer);
  const challenges = parts.challenges ?? new AcmeChallengeSolver(parts.signer, orders);
  challenges.resolveAuthorization = (url) => account.getAuthorization(url);
  return Object.assign(account, { signer: parts.signer, orders, challenges });
}
