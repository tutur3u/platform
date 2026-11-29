/**
 * Dependency-free rehype transforms for rendering Markdown-source pages.
 * They operate on plain hast objects, so any unified pipeline (Streamdown,
 * react-markdown, a server renderer) can run them after sanitization.
 */
import GithubSlugger from 'github-slugger';
import { wikiHeadingAnchor } from '../urls';

export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

export const wikiCalloutKinds = [
  'note',
  'tip',
  'important',
  'warning',
  'caution',
] as const;
export type WikiCalloutKind = (typeof wikiCalloutKinds)[number];

const headingTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const calloutMarker = /^\s*\[!(note|tip|important|warning|caution)\][ \t]*\n?/i;

export function hastText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(hastText).join('');
}

function visit(node: HastNode, fn: (node: HastNode) => void) {
  fn(node);
  for (const child of node.children ?? []) visit(child, fn);
}

const CLOBBER_PREFIX = 'user-content-';
const DROPPED_TAGS = new Set(['picture', 'source']);

/**
 * Keeps author HTML from clobbering page ids and from loading sources that
 * bypass the href guard: prefixes `id`/`name` with `user-content-`, rewrites
 * in-page `#` links to match (except `#wiki-heading-` anchors, whose ids
 * rehypeWikiHeadingIds sets afterwards), unwraps `<picture>`, drops
 * `<source>` and strips `srcset`/`srcSet`. Run it right after sanitization.
 */
export function rehypeWikiIsolateUserContent() {
  const prefix = (value: unknown) =>
    typeof value === 'string' && value && !value.startsWith(CLOBBER_PREFIX)
      ? `${CLOBBER_PREFIX}${value}`
      : value;
  const clean = (node: HastNode) => {
    if (!node.children) return;
    const next: HastNode[] = [];
    for (const child of node.children) {
      if (child.type === 'element' && DROPPED_TAGS.has(child.tagName ?? '')) {
        if (child.tagName === 'picture') {
          clean(child);
          next.push(...(child.children ?? []));
        }
        continue;
      }
      if (child.type === 'element' && child.properties) {
        const props = child.properties;
        delete props.srcSet;
        delete props.srcset;
        if ('id' in props) props.id = prefix(props.id);
        if ('name' in props) props.name = prefix(props.name);
        const href = props.href;
        if (
          child.tagName === 'a' &&
          typeof href === 'string' &&
          href.startsWith('#') &&
          !href.startsWith('#wiki-heading-') &&
          !href.startsWith(`#${CLOBBER_PREFIX}`) &&
          href.length > 1
        )
          props.href = `#${CLOBBER_PREFIX}${href.slice(1)}`;
      }
      clean(child);
      next.push(child);
    }
    node.children = next;
  };
  return (tree: HastNode) => clean(tree);
}

/** Gives every heading the same `wiki-heading-<slug>` id the TOC links to. */
export function rehypeWikiHeadingIds() {
  return (tree: HastNode) => {
    const slugger = new GithubSlugger();
    visit(tree, (node) => {
      if (node.type !== 'element' || !headingTags.has(node.tagName ?? ''))
        return;
      const text = hastText(node).trim();
      if (!text) return;
      node.properties = {
        ...node.properties,
        id: wikiHeadingAnchor(slugger.slug(text)),
      };
    });
  };
}

function firstParagraph(node: HastNode): HastNode | undefined {
  return node.children?.find(
    (child) => child.type === 'element' && child.tagName === 'p'
  );
}

/**
 * Converts GitHub alert blockquotes (`> [!WARNING]`) into callouts: the
 * marker text is removed and `data-callout="<kind>"` is set on the
 * blockquote for the renderer to style.
 */
export function rehypeWikiCallouts() {
  return (tree: HastNode) => {
    visit(tree, (node) => {
      if (node.type !== 'element' || node.tagName !== 'blockquote') return;
      const paragraph = firstParagraph(node);
      const first = paragraph?.children?.[0];
      if (!paragraph || first?.type !== 'text') return;
      const match = calloutMarker.exec(first.value ?? '');
      if (!match?.[1]) return;
      const kind = match[1].toLowerCase() as WikiCalloutKind;
      first.value = (first.value ?? '').slice(match[0].length);
      if (!first.value) {
        paragraph.children = paragraph.children?.slice(1) ?? [];
        const next = paragraph.children[0];
        if (next?.type === 'element' && next.tagName === 'br')
          paragraph.children = paragraph.children.slice(1);
      }
      if (!paragraph.children?.length)
        node.children = (node.children ?? []).filter((c) => c !== paragraph);
      node.properties = {
        ...node.properties,
        dataCallout: kind,
      };
    });
  };
}

/**
 * GFM requires a header row, so key/value tables are often written with a
 * blank one (`| | |`). Drops a `<thead>` whose cells hold no text and no
 * media, leaving the table to start at its first data row.
 */
export function rehypeWikiDropEmptyTableHead() {
  const hasMedia = (node: HastNode): boolean =>
    (node.type === 'element' &&
      ['img', 'video', 'svg'].includes(node.tagName ?? '')) ||
    (node.children ?? []).some(hasMedia);
  return (tree: HastNode) => {
    visit(tree, (node) => {
      if (node.type !== 'element' || node.tagName !== 'table') return;
      node.children = (node.children ?? []).filter(
        (child) =>
          !(
            child.type === 'element' &&
            child.tagName === 'thead' &&
            hastText(child).trim() === '' &&
            !hasMedia(child)
          )
      );
    });
  };
}

const youtubeId = /^[A-Za-z0-9_-]{11}$/;

/** Returns the video id for a YouTube watch/share/embed URL, else null. */
export function parseYouTubeId(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = url.pathname.slice(1);
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (url.pathname === '/watch') id = url.searchParams.get('v');
      else
        id =
          /^\/(?:embed|shorts|live)\/([^/]+)/.exec(url.pathname)?.[1] ?? null;
    }
    return id && youtubeId.test(id) ? id : null;
  } catch {
    return null;
  }
}

const videoFile = /\.(mp4|webm|ogg)$/i;

/** A paragraph holding only a bare link to a video becomes an embed. */
export function wikiEmbedFor(
  href: string
): { kind: 'youtube'; id: string } | { kind: 'video'; src: string } | null {
  const id = parseYouTubeId(href);
  if (id) return { kind: 'youtube', id };
  try {
    const url = new URL(href);
    if (url.protocol === 'https:' && videoFile.test(url.pathname))
      return { kind: 'video', src: url.href };
  } catch {}
  return null;
}
