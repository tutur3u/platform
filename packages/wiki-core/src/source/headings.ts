import GithubSlugger from 'github-slugger';
import { wikiHeadingAnchor } from '../urls.js';
import {
  parseAtxHeading,
  replaceInlineLinks,
  replaceWikiLinks,
  stripAtxClosingSequence,
  stripHtmlTags,
} from './scan.js';
import { wikiCodeFence } from './text.js';

export interface WikiHeading {
  depth: number;
  text: string;
  /** Rendered element id, already carrying the `wiki-heading-` prefix. */
  id: string;
}

/** Inline Markdown to the text a reader sees in the heading. */
export function headingText(inline: string): string {
  const linked = replaceInlineLinks(
    replaceWikiLinks(replaceInlineLinks(inline, true), (target, label) =>
      (label ?? target).trim()
    ),
    false
  );
  return stripHtmlTags(linked, '')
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
    const heading = parseAtxHeading(line.trimEnd());
    if (!heading) continue;
    const text = headingText(stripAtxClosingSequence(heading.content));
    if (!text) continue;
    headings.push({
      depth: heading.depth,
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
