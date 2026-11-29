/**
 * github-slugger: lowercase, drop punctuation and emoji, spaces to hyphens.
 * Inline HTML in headings is not supported (its < > are dropped).
 * Shared by generate-toc.mjs and check-links.mjs.
 */
export function slug(text) {
  return text
    .replace(/`([^`]*)`/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\- ]/gu, '')
    .replace(/ /g, '-');
}
