import { slug as headingSlug } from 'github-slugger';
import { headingText } from './headings';
import { slugifyWikiSegment, wikiCodeFence } from './text';

/**
 * `[[target]]`, `[[target|Label]]`, `[[target#heading|Label]]` and
 * `[[space-slug:target]]`. Targets are page paths (`guides/setup`) or titles
 * (`Run of show`); each segment is slugified, so both forms resolve.
 */
export interface WikiLinkTarget {
  /** Other space's slug, or undefined for the current space. */
  space?: string;
  path: string;
  fragment?: string;
  label: string;
  raw: string;
  /** Character offset of `raw` in the source. */
  index: number;
}

const wikilink = /\[\[([^\][\n|]{1,300})(?:\|([^\][\n]{1,300}))?\]\]/g;
const spacePattern = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function normalizeWikiPath(value: string): string {
  return value
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((segment) => slugifyWikiSegment(segment))
    .join('/');
}

function parseTarget(
  raw: string,
  body: string,
  label: string | undefined,
  index: number
): WikiLinkTarget | undefined {
  let target = body.trim();
  let space: string | undefined;
  const colon = target.indexOf(':');
  if (colon > 0) {
    const candidate = target.slice(0, colon).trim();
    if (spacePattern.test(candidate)) {
      space = candidate;
      target = target.slice(colon + 1);
    }
  }
  const hash = target.indexOf('#');
  const fragmentRaw = hash >= 0 ? target.slice(hash + 1).trim() : '';
  const pathRaw = hash >= 0 ? target.slice(0, hash) : target;
  const path = normalizeWikiPath(pathRaw);
  if (!path) return;
  const fragment = fragmentRaw ? headingSlug(headingText(fragmentRaw)) : '';
  return {
    ...(space && { space }),
    path,
    ...(fragment && { fragment }),
    label: (label ?? pathRaw.split('/').at(-1) ?? path).trim() || path,
    raw,
    index,
  };
}

/**
 * Visits source regions outside fenced code blocks and inline code spans,
 * so `[[x]]` in examples stays literal.
 */
function forEachProseSegment(
  markdown: string,
  visit: (segment: string, offset: number) => string
): string {
  const out: string[] = [];
  let offset = 0;
  let fenceMarker: string | null = null;
  for (const line of markdown.split(/(?<=\n)/)) {
    const next = wikiCodeFence(line, fenceMarker);
    if (fenceMarker || next) {
      fenceMarker = next;
      out.push(line);
    } else {
      const parts = line.split(/(`+[^`]*`+)/);
      let local = offset;
      out.push(
        parts
          .map((part) => {
            const result = part.startsWith('`') ? part : visit(part, local);
            local += part.length;
            return result;
          })
          .join('')
      );
    }
    offset += line.length;
  }
  return out.join('');
}

export function extractWikiLinks(markdown: string): WikiLinkTarget[] {
  const links: WikiLinkTarget[] = [];
  forEachProseSegment(markdown, (segment, offset) => {
    for (const match of segment.matchAll(wikilink)) {
      const parsed = parseTarget(
        match[0],
        match[1] ?? '',
        match[2],
        offset + (match.index ?? 0)
      );
      if (parsed) links.push(parsed);
    }
    return segment;
  });
  return links;
}

/** Distinct `{ space, path }` pairs for the backlink index. */
export function wikiLinkIndex(
  markdown: string,
  currentSpace: string
): { space: string; path: string }[] {
  const seen = new Map<string, { space: string; path: string }>();
  for (const link of extractWikiLinks(markdown)) {
    const space = link.space ?? currentSpace;
    seen.set(`${space}\u0000${link.path}`, { space, path: link.path });
  }
  return [...seen.values()].slice(0, 500);
}

function escapeLabel(label: string): string {
  return label.replace(/[\\[\]]/g, (char) => `\\${char}`);
}

/**
 * Rewrites wikilinks into ordinary Markdown links before rendering. The
 * caller maps each target to an href (and decides how missing pages link).
 */
export function rewriteWikiLinks(
  markdown: string,
  hrefFor: (target: WikiLinkTarget) => string
): string {
  return forEachProseSegment(markdown, (segment, offset) =>
    segment.replace(
      wikilink,
      (raw, body: string, label: string | undefined, matchOffset: number) => {
        const parsed = parseTarget(raw, body, label, offset + matchOffset);
        if (!parsed) return raw;
        const href = hrefFor(parsed).replace(
          /[()\s<>]/g,
          (char) =>
            `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
        );
        return `[${escapeLabel(parsed.label)}](${href})`;
      }
    )
  );
}
