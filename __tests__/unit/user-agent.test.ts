import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { buildUserAgent, getPackageInfo } from '../../src/lib/utils/user-agent.js';

const pkgVersion = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8')) as {
    version: string;
  }
).version;

describe('getPackageInfo', () => {
  it('returns name, version, homepage', () => {
    const info = getPackageInfo();
    expect(info.name).toBe('acme-love');
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(info.homepage).toContain('github.com');
  });

  it('is cached on repeated calls', () => {
    const a = getPackageInfo();
    const b = getPackageInfo();
    expect(a).toBe(b);
  });
});

describe('buildUserAgent', () => {
  it('includes package name and version', () => {
    const ua = buildUserAgent();
    expect(ua).toMatch(/^acme-love\/\d+\.\d+\.\d+/);
  });

  it('reports the version from package.json, not the 0.0.0-dev fallback', () => {
    expect(getPackageInfo().version).toBe(pkgVersion);
    expect(buildUserAgent()).toContain(`acme-love/${pkgVersion} `);
  });

  it('includes Node version', () => {
    const ua = buildUserAgent();
    expect(ua).toContain('Node/');
  });

  it('includes homepage URL', () => {
    const ua = buildUserAgent();
    expect(ua).toContain('+https://');
  });
});
