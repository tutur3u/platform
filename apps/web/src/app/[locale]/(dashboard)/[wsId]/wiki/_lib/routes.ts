import { wikiSourcePathSchema } from '@tuturuuu/wiki-core/source';

/**
 * Wiki page paths are kebab-case segments, so a segment starting with `_`
 * can never be a page. Page views use these as a trailing segment
 * (`/wiki/<space>/<path>/_edit`) because a catch-all route cannot have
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

/** URL builders; `ws` is the workspace segment as it appears in the URL. */
export function wikiHref(ws: string) {
  const base = `/${encodeURIComponent(ws)}/wiki`;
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
