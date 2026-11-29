#!/usr/bin/env node
/*
 * Writes the README table of contents between <!-- TOC-START --> and
 * <!-- TOC-END -->: every ## and ### heading outside code fences, in order,
 * linked to the <a id="..."></a> just above the heading when there is one
 * (npm renders those), else to the GitHub-style anchor (duplicates get -1, -2).
 *
 *   node scripts/generate-toc.mjs           update README.md
 *   node scripts/generate-toc.mjs --check   exit 1 if README.md is out of date (read-only)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const README = new URL('../README.md', import.meta.url);
const START = '<!-- TOC-START -->';
const END = '<!-- TOC-END -->';

/**
 * github-slugger: lowercase, drop punctuation and emoji, spaces to hyphens.
 * Inline HTML in headings is not supported (none in README; its < > are dropped).
 */
function slug(text) {
  return text
    .replace(/`([^`]*)`/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\- ]/gu, '')
    .replace(/ /g, '-');
}

function toc(markdown) {
  const seen = new Map();
  const lines = [];
  let fenced = false;
  let explicitId;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const anchor = !fenced && /^<a id="([^"]+)"><\/a>$/.exec(line.trim());
    if (anchor) {
      explicitId = anchor[1];
      continue;
    }
    const m = !fenced && /^(##|###) (.+?)\s*$/.exec(line);
    if (!m) {
      if (line.trim()) explicitId = undefined;
      continue;
    }
    const id = explicitId;
    explicitId = undefined;
    if (/^table of contents$/i.test(m[2])) continue;
    const text = m[2].replace(/^[\p{Extended_Pictographic}️‍ ]+/u, '');
    const base = slug(m[2]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const indent = m[1] === '###' ? '  ' : '';
    lines.push(`${indent}- [${text}](#${id ?? (n ? `${base}-${n}` : base)})`);
  }
  return lines.join('\n');
}

const readme = readFileSync(README, 'utf8');
const start = readme.indexOf(START);
const end = readme.indexOf(END);
if (start === -1 || end < start) {
  console.error(`README.md needs ${START} and ${END} markers`);
  process.exit(1);
}
const updated = `${readme.slice(0, start + START.length)}\n\n${toc(readme)}\n\n${readme.slice(end)}`;

if (process.argv.includes('--check')) {
  if (updated !== readme) {
    console.error('README.md table of contents is out of date: run npm run toc');
    process.exit(1);
  }
  console.log('README.md table of contents is up to date.');
} else if (updated !== readme) {
  writeFileSync(README, updated);
  console.log('README.md table of contents updated.');
} else {
  console.log('README.md table of contents is up to date.');
}
