import { styleText } from 'node:util';

type Style = Parameters<typeof styleText>[0];

/** Colour for stdout; plain text when stdout is not a colour terminal or NO_COLOR is set. */
export const paint = (style: Style, text: string): string => styleText(style, text);
export const paintErr = (style: Style, text: string): string =>
  styleText(style, text, { stream: process.stderr });

export interface SpinnerHandle {
  start(text: string): SpinnerHandle;
  succeed(text?: string): SpinnerHandle;
  fail(text?: string): SpinnerHandle;
  info(text?: string): SpinnerHandle;
  warn(text?: string): SpinnerHandle;
  stop(): void;
}

/** Progress as one stderr line per step (no spinner: cron, CI and --json gain nothing from it). */
export function createSpinner(): SpinnerHandle {
  let current = '';
  const line = (symbol: string, style: Style, text?: string): void => {
    const msg = text ?? current;
    if (msg) process.stderr.write(`${paintErr(style, symbol)} ${paintErr(style, msg)}\n`);
  };
  return {
    start(text: string) {
      current = text;
      process.stderr.write(`${paintErr('gray', '…')} ${text}\n`);
      return this;
    },
    succeed(text?: string) {
      line('✔', 'green', text);
      return this;
    },
    fail(text?: string) {
      line('✖', 'red', text);
      return this;
    },
    info(text?: string) {
      line('ℹ', 'cyan', text);
      return this;
    },
    warn(text?: string) {
      line('⚠', 'yellow', text);
      return this;
    },
    stop() {},
  };
}

export const symbols = {
  success: paint('green', '✔'),
  fail: paint('red', '✖'),
  warn: paint('yellow', '⚠'),
  info: paint('cyan', 'ℹ'),
};

export function heading(title: string) {
  console.log('\n' + paint(['bold', 'blue'], title));
}

export function kv(label: string, value: string) {
  console.log('  ' + paint('gray', label + ':') + ' ' + paint('white', value));
}

/** Lightweight render helpers to avoid scattered console.log formatting */
export const render = {
  line(msg = '') {
    console.log(msg);
  },
  success(msg: string) {
    console.log(symbols.success + ' ' + paint('green', msg));
  },
  info(msg: string) {
    console.log(symbols.info + ' ' + paint('cyan', msg));
  },
  dim(msg: string) {
    console.log(symbols.info + ' ' + paint('gray', msg));
  },
  warn(msg: string) {
    console.log(symbols.warn + ' ' + paint('yellow', msg));
  },
  error(msg: string) {
    console.log(symbols.fail + ' ' + paint('red', msg));
  },
  list(values: string[]) {
    values.forEach((v) => console.log('  - ' + paint('white', v)));
  },
};
