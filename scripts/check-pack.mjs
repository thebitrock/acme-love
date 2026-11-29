#!/usr/bin/env node
// Verify the npm tarball: every entry point in package.json is packed, and no
// tests, TypeScript sources, sourcemaps or dev build output are. Run after
// `npm run build:prod`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
const files = new Set(JSON.parse(out)[0].files.map((f) => f.path));

/** Collect every file path referenced by an exports/bin value. */
function targets(value) {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(targets);
  return [];
}
const required = [
  ...targets(pkg.main),
  ...targets(pkg.types),
  ...targets(pkg.bin),
  ...targets(pkg.exports),
  'package.json',
  'README.md',
  'LICENSE',
].map((p) => p.replace(/^\.\//, ''));

const problems = [];
for (const path of new Set(required)) {
  if (!files.has(path)) problems.push(`missing: ${path}`);
}
for (const path of files) {
  if (/^(src|__tests__|dist\/src|dist\/__tests__)\//.test(path))
    problems.push(`unexpected: ${path}`);
  else if (path.endsWith('.map')) problems.push(`sourcemap: ${path}`);
  else if (path.endsWith('.ts') && !path.endsWith('.d.ts')) problems.push(`source: ${path}`);
}

if (problems.length > 0) {
  console.error(`Package check failed (${files.size} files):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `Package check passed: ${files.size} files, ${new Set(required).size} entry points present.`,
);
