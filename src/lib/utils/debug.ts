/**
 * Debug logging utilities for ACME Love
 *
 * Simple debug system that can be enabled with DEBUG environment variable:
 *
 * DEBUG=acme-love:* - All debug output
 * DEBUG=acme-love:nonce - Only nonce manager debug
 * DEBUG=acme-love:http - Only HTTP debug
 * DEBUG=acme-love:challenge - Only challenge debug
 *
 * In production, debug output is automatically disabled unless DEBUG is set.
 */

import { format } from 'node:util';

/**
 * Whether `DEBUG` enables `acme-love:<namespace>`. Entries are comma- or
 * space-separated; `*`, `acme-love:*` and `acme-love:<namespace>` match, so
 * `DEBUG=express:*` in a host app does not turn on HTTP logging here.
 */
export function debugEnabled(debugEnv: string, namespace: string): boolean {
  return debugEnv
    .split(/[\s,]+/)
    .some((e) => e === '*' || e === 'acme-love:*' || e === `acme-love:${namespace}`);
}

/** Logger for one namespace; writes to stderr so it never mixes with program output. */
export function createDebugger(
  namespace: string,
  debugEnv: string = process.env.DEBUG || '',
): (message: string, ...args: unknown[]) => void {
  const shouldLog = debugEnabled(debugEnv, namespace);
  return (message: string, ...args: unknown[]): void => {
    if (shouldLog) {
      const formattedMessage = format(message, ...args);
      process.stderr.write(
        `[${new Date().toISOString()}] acme-love:${namespace} ${formattedMessage}\n`,
      );
    }
  };
}

export const debugNonce = createDebugger('nonce');
export const debugHttp = createDebugger('http');
export const debugChallenge = createDebugger('challenge');
export const debugClient = createDebugger('client');
export const debugValidator = createDebugger('validator');

export const debugMain = createDebugger('main');
