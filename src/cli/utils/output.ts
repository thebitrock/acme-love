import { chmodSync, renameSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { UsageError } from './errors.js';

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

/**
 * Whether `name` is a DNS name (ASCII or punycode), optionally with a leading `*.`.
 * Such a name contains no `/`, `\` or `..`, so it is safe as a file name.
 */
export function isDnsName(name: string): boolean {
  const host = name.startsWith('*.') ? name.slice(2) : name;
  return host.length > 0 && host.length <= 253 && host.split('.').every((l) => LABEL.test(l));
}

/**
 * Domains from repeated and/or comma-separated `-d` values: trimmed, lower-cased,
 * de-duplicated, each checked to be a DNS name.
 */
export function parseDomains(values: string | string[] | undefined): string[] {
  const list = (Array.isArray(values) ? values : [values ?? ''])
    .flatMap((v) => v.split(','))
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  for (const name of list) {
    if (!isDnsName(name)) throw new UsageError(`Invalid domain name "${name}"`);
  }
  return [...new Set(list)];
}

/**
 * `<outputDir>/<name>.crt` and `.key` for the first domain; `*.example.com`
 * becomes `_wildcard.example.com`. Throws when `domain` is not a DNS name (#97).
 */
export function certificateFilePaths(
  outputDir: string,
  domain: string,
): { certPath: string; keyPath: string } {
  if (!isDnsName(domain)) throw new UsageError(`Invalid domain name "${domain}"`);
  const base = domain.replace(/^\*\./, '_wildcard.');
  return { certPath: join(outputDir, `${base}.crt`), keyPath: join(outputDir, `${base}.key`) };
}

/**
 * Write several files so that a crash, a full disk or a reload in between
 * never leaves a mix of old and new content: each file goes to `<path>.tmp`
 * (with its final mode) first, and only when all are written are they renamed
 * over their targets.
 */
export function writeFilesAtomic(files: { path: string; data: string; mode?: number }[]): void {
  const written: string[] = [];
  try {
    for (const { path, data, mode } of files) {
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, data, mode === undefined ? {} : { mode });
      written.push(tmp);
      if (mode !== undefined) chmodSync(tmp, mode); // the umask may have narrowed it
    }
  } catch (error) {
    for (const tmp of written) rmSync(tmp, { force: true });
    throw error;
  }
  files.forEach(({ path }, i) => renameSync(written[i] as string, path));
}
