#!/usr/bin/env node
/**
 * Checks every internal link in the built site (`site/dist`) against the files on disk.
 *
 * This reads the build output instead of crawling a preview server. Starlight repeats the full
 * sidebar on every page, so the site holds well over a million links but only about as many unique
 * targets as it has pages. A crawler processes every one of them (20+ minutes in CI); collecting the
 * unique targets first takes seconds.
 *
 * External links and `#fragment` targets are not checked.
 *
 * Usage: node site/scripts/check-links.mjs   (after `pnpm --filter site run build`)
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = '/simply-plugins-core';
const origin = 'http://site.invalid';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

const tagPattern = /<(?:a|link|script|img|source|iframe)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const urlPattern = /\s(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

const isFile = (path) => existsSync(path) && statSync(path).isFile();

function resolves(pathname) {
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
  let path;
  try {
    path = join(dist, decodeURIComponent(pathname.slice(base.length)));
  } catch {
    return false;
  }
  // GitHub Pages serves `/foo` from `foo`, `foo.html`, or `foo/index.html`.
  return isFile(path) || isFile(`${path}.html`) || isFile(join(path, 'index.html'));
}

if (!existsSync(dist)) {
  console.error('site/dist does not exist. Run `pnpm --filter site run build` first.');
  process.exit(1);
}

const pages = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.html'));

/** Unique internal path -> the pages that link to it. */
const targets = new Map();

for (const page of pages) {
  const pageUrl = `${origin}${base}/${page
    .split(sep)
    .join('/')
    .replace(/(^|\/)index\.html$/, '$1')}`;
  const html = readFileSync(join(dist, page), 'utf8');

  for (const [tag] of html.matchAll(tagPattern)) {
    for (const [, double, single, bare] of tag.matchAll(urlPattern)) {
      // One pass, so the `&` from a decoded `&amp;` can't start a second entity.
      const link = (double ?? single ?? bare).replace(/&(?:amp|#38|#x26);/gi, '&');
      const url = URL.parse(link, pageUrl);
      const target = url === null ? link : url.origin === origin ? url.pathname : undefined;
      if (target === undefined) continue;
      if (!targets.has(target)) targets.set(target, new Set());
      targets.get(target).add(page);
    }
  }
}

// An empty result means the build or the patterns above broke, not that every link is fine.
if (targets.size === 0) {
  console.error(`Found no internal links in ${pages.length} page(s) under site/dist.`);
  process.exit(1);
}

const broken = [...targets].filter(([target]) => !resolves(target));

for (const [target, sources] of broken) {
  const [first] = sources;
  const others = sources.size > 1 ? ` and ${sources.size - 1} other page(s)` : '';
  console.error(`Broken link: ${target}\n  linked from ${first}${others}`);
}

console.log(`Checked ${targets.size} unique internal links across ${pages.length} pages: ${broken.length} broken.`);
process.exit(broken.length > 0 ? 1 : 0);
