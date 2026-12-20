import {
  wikiSourcePathSchema,
  wikiSourceSpaceSlugSchema,
} from '@tuturuuu/wiki-core/source';

/**
 * Wiki page paths are kebab-case segments, so a segment starting with `_`
 * can never be a page. Page views use these as a trailing segment
 * (`/<space>/<path>/_edit`) because a catch-all route cannot have
 * child routes; `_new` stands alone after the space.
 */
export const WIKI_PAGE_VIEWS = ['_edit', '_history'] as const;
export type WikiPageView = 'read' | 'edit' | 'history';

export type WikiRoute =
  | { kind: 'page'; path: string; view: WikiPageView }
  | { kind: 'new' }
  | { kind: 'invalid' };

export function parseWikiRoute(segments: readonly string[]): WikiRoute {
  const decoded = segments.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return '';
    }
  });
  if (decoded.length === 1 && decoded[0] === '_new') return { kind: 'new' };
  const last = decoded.at(-1);
  const view: WikiPageView =
    last === '_edit' ? 'edit' : last === '_history' ? 'history' : 'read';
  const pathSegments = view === 'read' ? decoded : decoded.slice(0, -1);
  const path = pathSegments.join('/');
  return wikiSourcePathSchema.safeParse(path).success
    ? { kind: 'page', path, view }
    : { kind: 'invalid' };
}

export interface WikiLocation {
  spaceSlug?: string;
  activePath?: string;
}

const KNOWN_LOCALES = new Set(['en', 'vi']);

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Derives the active space slug and page path from a Wiki pathname
 * (mounted `/wiki/...` or app-relative `/<ws>/...`, with or without a locale).
 */
export function parseWikiLocation(pathname: string, ws: string): WikiLocation {
  const clean = pathname.split(/[?#]/u, 1)[0] ?? '';
  const segments = clean.split('/').filter(Boolean);
  let index = 0;
  if (segments[index] === 'wiki') index += 1;
  if (segments[index] && KNOWN_LOCALES.has(segments[index]!)) index += 1;
  const wsSegment = segments[index];
  if (!wsSegment || decodeSegment(wsSegment) !== decodeSegment(ws)) return {};
  const spaceSegment = segments[index + 1];
  if (!spaceSegment || spaceSegment === '-') return {};
  const spaceSlug = decodeSegment(spaceSegment);
  if (!wikiSourceSpaceSlugSchema.safeParse(spaceSlug).success) return {};
  const rest = segments.slice(index + 2);
  if (rest.length === 0) return { spaceSlug };
  const parsed = parseWikiRoute(rest);
  if (parsed.kind === 'page') {
    return { spaceSlug, activePath: parsed.path };
  }
  return { spaceSlug };
}

/** URL builders; `ws` is the workspace segment as it appears in the URL. */
export function wikiHref(ws: string) {
  const base = `/${encodeURIComponent(ws)}`;
  const space = (slug: string) => `${base}/${encodeURIComponent(slug)}`;
  const page = (slug: string, path: string) =>
    `${space(slug)}/${path.split('/').map(encodeURIComponent).join('/')}`;
  return {
    base,
    space,
    page,
    edit: (slug: string, path: string) => `${page(slug, path)}/_edit`,
    history: (slug: string, path: string) => `${page(slug, path)}/_history`,
    create: (slug: string, parent?: string) =>
      `${space(slug)}/_new${parent ? `?parent=${encodeURIComponent(parent)}` : ''}`,
  };
}

/** API path for a page's raw Markdown (`Export .md`). */
export function wikiMarkdownExportHref(
  wsId: string,
  space: string,
  path: string
) {
  const params = new URLSearchParams({ path, format: 'md' });
  return `/api/v1/workspaces/${encodeURIComponent(wsId)}/wiki/spaces/${encodeURIComponent(space)}/page?${params}`;
}

/**
 * Allowed internal href prefixes for rendered Wiki Markdown in `apps/wiki`,
 * covering mounted, unlocalized legacy Web, localized (`/en`, `/vi`) mounted
 * and legacy Web paths, and space asset paths.
 */
export function wikiMarkdownInternalPrefixes(
  contentBase: string,
  wsBase: string,
  assetPrefix: string,
  locales: readonly string[] = ['en', 'vi']
): string[] {
  const mountedBase = contentBase.replace(/\/+$/u, '');
  const plainBase = wsBase.replace(/\/+$/u, '');
  const mountPrefix = mountedBase.endsWith(plainBase)
    ? mountedBase.slice(0, mountedBase.length - plainBase.length)
    : '';
  const prefixes = [`${mountedBase}/`, `${plainBase}/wiki/`];
  for (const code of locales) {
    prefixes.push(
      `${mountPrefix}/${code}${plainBase}/`,
      `/${code}${plainBase}/wiki/`
    );
  }
  prefixes.push(`${assetPrefix}/`);
  return prefixes;
}
