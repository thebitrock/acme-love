import { describe, it, expect } from '@jest/globals';
import { join } from 'path';
import { certificateFilePaths, isDnsName } from '../../src/cli/utils/output.js';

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
