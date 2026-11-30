import type { ParsedResponseData } from '../transport/http-client.js';

/**
 * Target URLs of the `Link` header entries with relation `rel`, resolved
 * against `base`. Parsed with indexOf, no regex over the whole header: the
 * value comes from the server.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc8288#section-3
 */
export function linkUrls(
  headers: ParsedResponseData['headers'],
  rel: string,
  base: string,
): string[] {
  const raw = headers.link;
  const values = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const urls: string[] = [];
  for (const value of values) {
    let from = 0;
    for (;;) {
      const open = value.indexOf('<', from);
      const close = open === -1 ? -1 : value.indexOf('>', open);
      if (close === -1) break;
      const next = value.indexOf('<', close);
      const params = value.slice(close + 1, next === -1 ? value.length : next).split(';');
      const relations = params
        .map((p) => p.split('='))
        .filter(([key]) => key?.trim().toLowerCase() === 'rel')
        .flatMap(([, v = '']) => v.replace(/[",]/g, ' ').trim().split(' '));
      const target = value.slice(open + 1, close);
      if (relations.includes(rel) && URL.canParse(target, base)) {
        urls.push(new URL(target, base).href);
      }
      from = close + 1;
    }
  }
  return urls;
}
