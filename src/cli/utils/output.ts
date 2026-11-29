import { join } from 'path';

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

/**
 * Whether `name` is a DNS name (ASCII or punycode), optionally with a leading `*.`.
 * Such a name contains no `/`, `\` or `..`, so it is safe as a file name.
 */
export function isDnsName(name: string): boolean {
  const host = name.startsWith('*.') ? name.slice(2) : name;
  return host.length > 0 && host.length <= 253 && host.split('.').every((l) => LABEL.test(l));
}

/** `<outputDir>/<domain>.crt` and `.key`; throws when `domain` is not a DNS name (#97). */
export function certificateFilePaths(
  outputDir: string,
  domain: string,
): { certPath: string; keyPath: string } {
  if (!isDnsName(domain)) throw new Error(`Invalid domain name "${domain}"`);
  return { certPath: join(outputDir, `${domain}.crt`), keyPath: join(outputDir, `${domain}.key`) };
}
