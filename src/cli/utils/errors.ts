import {
  AcmeError,
  AuthorizationError,
  CAAError,
  ChallengeError,
  ConnectionError,
  DNSError,
  IncorrectResponseError,
  ServerMaintenanceError,
  TLSError,
  UnauthorizedError,
} from '../../index.js';
import { paintErr } from '../logger.js';

/** Central error handler for CLI commands with ACME maintenance heuristics. */
export function handleError(error: unknown): void {
  if (error instanceof ServerMaintenanceError) {
    console.error('\n' + paintErr('yellow', 'Service Maintenance'));
    console.error('The ACME server is currently under maintenance.');
    console.error('Check status: https://letsencrypt.status.io/');
    console.error('Try again later.');
    console.error(paintErr('gray', error.detail));
  } else if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (message.includes('maintenance') || message.includes('http 503')) {
      console.error('\n' + paintErr('yellow', 'Service Maintenance (heuristic)'));
      console.error(error.message);
    } else {
      console.error(paintErr('red', 'Error:'), error.message);
    }
  } else {
    console.error('Unknown error:', error);
  }
}

/** Invalid or missing command-line input, or the user said no to a prompt (exit code 2). */
export class UsageError extends Error {}

/** The new certificate and key were written, but --deploy-hook failed (exit code 5). */
export class DeployHookError extends Error {}

/**
 * Process exit codes: 0 success, 1 unexpected error, 2 usage error,
 * 3 challenge or authorization failed, 4 the CA rejected a request,
 * 5 the certificate was written but the deploy hook failed.
 */
export const EXIT = { ok: 0, error: 1, usage: 2, challenge: 3, ca: 4, deploy: 5 } as const;

/**
 * Exit code for an error thrown by a command; see {@link EXIT}. The CA's
 * validation errors (dns, connection, unauthorized, ...) mean a failed
 * challenge only for commands that issue (`issuance`); elsewhere, for example
 * a deactivated account answering `unauthorized`, they are CA errors.
 */
export function exitCodeFor(error: unknown, issuance = true): number {
  if (error instanceof UsageError) return EXIT.usage;
  if (error instanceof DeployHookError) return EXIT.deploy;
  if (error instanceof ChallengeError || error instanceof AuthorizationError) return EXIT.challenge;
  if (
    issuance &&
    // the CA's validation result for a challenge (RFC 8555 §8.2, §6.7)
    (error instanceof DNSError ||
      error instanceof IncorrectResponseError ||
      error instanceof ConnectionError ||
      error instanceof TLSError ||
      error instanceof CAAError ||
      error instanceof UnauthorizedError)
  ) {
    return EXIT.challenge;
  }
  if (error instanceof AcmeError) return EXIT.ca;
  return EXIT.error;
}
