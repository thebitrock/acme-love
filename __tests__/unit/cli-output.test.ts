import { describe, it, expect } from '@jest/globals';
import { join } from 'path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import {
  certificateFilePaths,
  isDnsName,
  parseDomains,
  writeFilesAtomic,
} from '../../src/cli/utils/output.js';

describe('certificateFilePaths (#97)', () => {
  it('builds <dir>/<domain>.crt and .key', () => {
    expect(certificateFilePaths('./certificates', 'example.com')).toEqual({
      certPath: join('certificates', 'example.com.crt'),
      keyPath: join('certificates', 'example.com.key'),
    });
  });

  it('accepts a wildcard and punycode', () => {
    expect(isDnsName('*.example.com')).toBe(true);
    expect(isDnsName('xn--80ak6aa92e.com')).toBe(true);
  });

  it.each([
    '../certificates-evil/x', // same prefix as ./certificates: passed the old startsWith check
    '../x',
    'a/b',
    'a\\b',
    '/etc/passwd',
    '..',
    'a..b',
    '',
    '*.',
    '-a.com',
    `${'a'.repeat(64)}.com`,
  ])('rejects %j', (domain) => {
    expect(() => certificateFilePaths('./certificates', domain)).toThrow('Invalid domain name');
  });
});

describe('parseDomains and wildcard file names (#41)', () => {
  it('accepts repeated and comma-separated values, trims, lower-cases and de-duplicates', () => {
    expect(parseDomains(['Example.com, *.example.com', 'www.example.com', 'example.com'])).toEqual([
      'example.com',
      '*.example.com',
      'www.example.com',
    ]);
    expect(parseDomains('a.test')).toEqual(['a.test']);
    expect(parseDomains(undefined)).toEqual([]);
  });

  it('rejects a name that is not a DNS name', () => {
    expect(() => parseDomains(['ok.test,../etc/passwd'])).toThrow(/Invalid domain name/);
  });

  it('names a wildcard certificate _wildcard.<domain>', () => {
    expect(certificateFilePaths('out', '*.example.com')).toEqual({
      certPath: join('out', '_wildcard.example.com.crt'),
      keyPath: join('out', '_wildcard.example.com.key'),
    });
  });
});

describe('writeFilesAtomic (#134)', () => {
  it('replaces every file, with its mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'acme-out-'));
    const [key, crt] = [join(dir, 'a.key'), join(dir, 'a.crt')];
    writeFileSync(key, 'old key');
    writeFilesAtomic([
      { path: key, data: 'new key', mode: 0o600 },
      { path: crt, data: 'new cert' },
    ]);
    expect(readFileSync(key, 'utf8')).toBe('new key');
    expect(readFileSync(crt, 'utf8')).toBe('new cert');
    expect(existsSync(`${key}.tmp`)).toBe(false);
    if (process.platform !== 'win32') expect(statSync(key).mode & 0o777).toBe(0o600);
  });

  it('leaves the old certificate and key intact when the second write fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'acme-out-'));
    const [key, crt] = [join(dir, 'a.key'), join(dir, 'a.crt')];
    writeFileSync(key, 'old key');
    writeFileSync(crt, 'old cert');
    mkdirSync(`${crt}.tmp`); // writing a.crt.tmp fails (EISDIR)
    expect(() =>
      writeFilesAtomic([
        { path: key, data: 'new key', mode: 0o600 },
        { path: crt, data: 'new cert' },
      ]),
    ).toThrow();
    expect(readFileSync(key, 'utf8')).toBe('old key');
    expect(readFileSync(crt, 'utf8')).toBe('old cert');
    expect(existsSync(`${key}.tmp`)).toBe(false);
  });
});
