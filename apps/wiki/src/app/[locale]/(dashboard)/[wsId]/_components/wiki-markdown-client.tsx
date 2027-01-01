'use client';

import {
  type WikiMarkdownVariant,
  WikiMarkdownView,
} from '@tuturuuu/ui/wiki/wiki-markdown-view';
import Link from '@tuturuuu/start-bridge/next/link';
import { useCallback } from 'react';

const LEGACY_WEB_WIKI_PREFIX = /^(\/(?:en|vi))?\/([^/]+)\/wiki\/$/u;

/**
 * Translates legacy Web Wiki hrefs (`/<ws>/wiki/<space>/<path>` or
 * `/<locale>/<ws>/wiki/<space>/<path>`) into mounted satellite paths
 * (`/wiki/<ws>/<space>/<path>` or `/wiki/<locale>/<ws>/<space>/<path>`) so
 * `next/link` routes to the real space instead of selecting space `"wiki"`.
 * Already-mounted `/wiki/<ws>/...` paths (including a space literally named
 * `wiki`) are returned unchanged.
 */
export function translateLegacyWikiHref(
  href: string,
  internalPrefixes: readonly string[]
): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  if (href === '/wiki' || href.startsWith('/wiki/')) return href;

  for (const prefix of internalPrefixes) {
    const match = LEGACY_WEB_WIKI_PREFIX.exec(prefix);
    if (!match) continue;
    const localePart = match[1] ?? '';
    const wsPart = match[2]!;
    const legacyBase = `${localePart}/${wsPart}/wiki`;
    const satellitePrefix =
      internalPrefixes.find(
        (candidate) =>
          candidate === `/wiki${localePart}/${wsPart}/` ||
          candidate === `${localePart}/${wsPart}/`
      ) ?? `/wiki${localePart}/${wsPart}/`;
    const satelliteBase = satellitePrefix.slice(0, -1);

    if (href.startsWith(prefix)) {
      return `${satellitePrefix}${href.slice(prefix.length)}`;
    }
    if (
      href === legacyBase ||
      href.startsWith(`${legacyBase}?`) ||
      href.startsWith(`${legacyBase}#`)
    ) {
      return `${satelliteBase}${href.slice(legacyBase.length)}`;
    }
  }

  return href;
}

/** Client Markdown renderer wired to the app router Link for SPA transitions. */
export function WikiMarkdownClient({
  markdown,
  internalPrefixes,
  className,
  variant,
}: {
  markdown: string;
  internalPrefixes: readonly string[];
  className?: string;
  variant?: WikiMarkdownVariant;
}) {
  const prefixKey = internalPrefixes.join('\0');
  const resolveHref = useCallback(
    (href: string) =>
      translateLegacyWikiHref(href, prefixKey ? prefixKey.split('\0') : []),
    [prefixKey]
  );

  return (
    <WikiMarkdownView
      className={className}
      internalPrefixes={internalPrefixes}
      linkComponent={Link}
      markdown={markdown}
      resolveHref={resolveHref}
      variant={variant}
    />
  );
}
