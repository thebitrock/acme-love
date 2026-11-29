import { readFileSync } from 'fs';

export interface PackageInfo {
  name: string;
  version: string;
  homepage: string;
}

let cachedPkg: PackageInfo | null = null;

/**
 * Load and cache package.json metadata (best-effort).
 *
 * Resolved from this module's URL (the package is pure ESM, so `require` and
 * `__dirname` do not exist): three levels up from `src/lib/utils/` and from
 * the published `dist/lib/utils/`. The four-level path is kept for builds that
 * emit with `rootDir: ./` (`dist/src/lib/utils/`).
 */
export function getPackageInfo(): PackageInfo {
  if (cachedPkg) return cachedPkg;

  const defaults: PackageInfo = {
    name: 'acme-love',
    version: '0.0.0-dev',
    homepage: 'https://github.com/thebitrock/acme-love',
  };

  for (const rel of ['../../../package.json', '../../../../package.json']) {
    try {
      const raw = JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf-8')) as {
        name?: string;
        version?: string;
        homepage?: string;
      };
      if (raw.name !== defaults.name) continue;
      cachedPkg = {
        name: raw.name,
        version: raw.version || defaults.version,
        homepage: raw.homepage || defaults.homepage,
      };
      return cachedPkg;
    } catch {
      // Not at this location (or unreadable): try the next one, then fall back to defaults.
    }
  }

  cachedPkg = defaults;
  return cachedPkg;
}

/** Build a standardized User-Agent string for outbound ACME HTTP calls */
export function buildUserAgent(): string {
  const { name, version, homepage } = getPackageInfo();
  return `${name}/${version} (+${homepage}; Node/${process.version.replace(/^v/, '')})`;
}
