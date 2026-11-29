#!/usr/bin/env node
// Check relative links and #anchors in the tracked Markdown files (offline;
// external URLs are not fetched). Exit 1 when a target file or anchor is missing.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { slug } from './md-slug.mjs';

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter((f) => f && f !== 'CHANGELOG.md');

/** Markdown without fenced code blocks and inline code */
function prose(md) {
  return md.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '').replace(/`[^`\n]*`/g, '');
}

const anchorCache = new Map();
function anchors(file) {
  if (!anchorCache.has(file)) {
    const md = prose(readFileSync(file, 'utf8'));
    const ids = new Set([...md.matchAll(/<a id="([^"]+)"><\/a>/g)].map((m) => m[1]));
    const seen = new Map();
    for (const [, text] of md.matchAll(/^#{1,6} (.+?)\s*$/gm)) {
      const base = slug(text);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      ids.add(n === 0 ? base : `${base}-${n}`);
    }
    anchorCache.set(file, ids);
  }
  return anchorCache.get(file);
}

const problems = [];
for (const file of files) {
  for (const [, link] of prose(readFileSync(file, 'utf8')).matchAll(/\]\(([^)\s]+)[^)]*\)/g)) {
    if (/^[a-z]+:/i.test(link)) continue; // http:, https:, mailto:
    const [path, anchor] = link.split('#');
    const target = path ? normalize(join(dirname(file), decodeURI(path))) : file;
    if (!existsSync(target)) problems.push(`${file}: ${link} (no such file)`);
    else if (anchor && target.endsWith('.md') && !anchors(target).has(anchor))
      problems.push(`${file}: ${link} (no such anchor)`);
  }
}

if (problems.length > 0) {
  console.error(`Broken links:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Links OK in ${files.length} Markdown files.`);
