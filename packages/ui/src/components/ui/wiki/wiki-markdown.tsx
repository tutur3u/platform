import { rewriteWikiLinks } from '@tuturuuu/wiki-core/source';
import type { WikiLinkClickHandler, WikiLinkComponent } from './wiki-link';
import {
  type WikiMarkdownVariant,
  WikiMarkdownView,
} from './wiki-markdown-view';

export interface WikiPageLinkTarget {
  /** Another space's slug; absent for the current space. */
  space?: string;
  path: string;
  /** Heading slug without the `wiki-heading-` prefix. */
  fragment?: string;
}

export interface WikiMarkdownProps {
  markdown: string;
  /** Slug of the space the page belongs to; same-space links omit `space`. */
  spaceSlug: string;
  /** Maps a `[[wikilink]]` target to an app href (see `wikiPageHrefFactory`). */
  hrefForPage: (target: WikiPageLinkTarget) => string;
  /** App path prefixes that rendered links may point to, e.g. `/en/ws/wiki`. */
  internalPrefixes: string[];
  /** Optional router Link component for internal page links; defaults to plain `<a>`. */
  linkComponent?: WikiLinkComponent;
  /** Called on unmodified left-click of a router-managed internal link. */
  onInternalLinkClick?: WikiLinkClickHandler;
  className?: string;
  /** `compact` renders comment-sized text without heading anchors. */
  variant?: WikiMarkdownVariant;
}

/** Rewrites `[[wikilinks]]` into Markdown links using `hrefForPage`. */
export function rewriteWikiMarkdown(
  markdown: string,
  spaceSlug: string,
  hrefForPage: WikiMarkdownProps['hrefForPage']
) {
  return rewriteWikiLinks(markdown, (target) =>
    hrefForPage({
      ...(target.space &&
        target.space !== spaceSlug && { space: target.space }),
      path: target.path,
      ...(target.fragment && { fragment: target.fragment }),
    })
  );
}

/**
 * Renders a Markdown-source wiki page. Safe to call from server components:
 * wikilinks are rewritten here and only the resulting string crosses into
 * the client renderer, so `hrefForPage` never has to be serializable.
 */
export function WikiMarkdown({
  markdown,
  spaceSlug,
  hrefForPage,
  internalPrefixes,
  linkComponent,
  onInternalLinkClick,
  className,
  variant,
}: WikiMarkdownProps) {
  const source = rewriteWikiMarkdown(markdown, spaceSlug, hrefForPage);
  return (
    <WikiMarkdownView
      className={className}
      internalPrefixes={internalPrefixes}
      linkComponent={linkComponent}
      markdown={source}
      onInternalLinkClick={onInternalLinkClick}
      variant={variant}
    />
  );
}

/**
 * Builds a `hrefForPage` for routes shaped `<basePath>/<space>/<path>`, with
 * fragments pointing at the renderer's `wiki-heading-<slug>` ids.
 */
export function wikiPageHrefFactory(basePath: string, currentSpace: string) {
  const base = basePath.replace(/\/+$/, '');
  return ({ space, path, fragment }: WikiPageLinkTarget) => {
    const segments = [space ?? currentSpace, ...path.split('/')]
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/');
    const hash = fragment
      ? `#wiki-heading-${encodeURIComponent(fragment)}`
      : '';
    return `${base}/${segments}${hash}`;
  };
}
