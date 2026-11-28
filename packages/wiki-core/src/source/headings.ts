import GithubSlugger from 'github-slugger';
import { wikiHeadingAnchor } from '../urls.js';
import { wikiCodeFence } from './text.js';

export interface WikiHeading {
  depth: number;
  text: string;
  /** Rendered element id, already carrying the `wiki-heading-` prefix. */
  id: string;
}

const atx = /^ {0,3}(#{1,6})[ \t]+(.+)$/;

/** Inline Markdown to the text a reader sees in the heading. */
export function headingText(inline: string): string {
  return inline
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, t, l) =>
      String(l ?? t).trim()
    )
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1')
    .trim();
}

/** ATX headings outside code fences, with ids matching the renderer. */
export function extractWikiHeadings(markdown: string): WikiHeading[] {
  const slugger = new GithubSlugger();
  const headings: WikiHeading[] = [];
  let fenceMarker: string | null = null;
  for (const line of markdown.split('\n')) {
    const next = wikiCodeFence(line, fenceMarker);
    if (fenceMarker || next) {
      fenceMarker = next;
      continue;
    }
    const match = atx.exec(line.trimEnd());
    if (!match?.[1] || !match[2]) continue;
    const text = headingText(match[2].replace(/[ \t]+#+$/, ''));
    if (!text) continue;
    headings.push({
      depth: match[1].length,
      text,
      id: wikiHeadingAnchor(slugger.slug(text)),
    });
  }
  return headings;
}

/** Table-of-contents entries: depth 2-4 by default, at most 200. */
export function wikiTableOfContents(
  markdown: string,
  { minDepth = 2, maxDepth = 4 } = {}
): WikiHeading[] {
  return extractWikiHeadings(markdown)
    .filter(({ depth }) => depth >= minDepth && depth <= maxDepth)
    .slice(0, 200);
}

export { GithubSlugger as WikiSlugger };
