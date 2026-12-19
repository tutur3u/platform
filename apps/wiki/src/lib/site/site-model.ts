/**
 * Pure model for the Wiki "Website" area: turns a workspace's CMS site
 * (collections, entries, blocks and assets) into sections and pages, and
 * computes the writes an editor action needs. No framework or network code.
 */

export type SitePageStatus = 'draft' | 'scheduled' | 'published' | 'archived';

type JsonRecord = Record<string, unknown>;

export interface SiteSource {
  binding: {
    canonical_project: {
      display_name: string;
      metadata?: unknown;
    } | null;
  };
  collections: ReadonlyArray<{
    id: string;
    slug: string;
    title: string;
    collection_type: string;
    is_enabled: boolean;
  }>;
  entries: ReadonlyArray<{
    id: string;
    collection_id: string;
    slug: string;
    title: string;
    summary: string | null;
    status: SitePageStatus;
    sort_order: number;
    updated_at: string;
    profile_data?: unknown;
  }>;
  blocks: ReadonlyArray<{
    id: string;
    entry_id: string;
    block_type: string;
    sort_order: number;
    content: unknown;
  }>;
  assets: ReadonlyArray<{
    id: string;
    entry_id: string | null;
    asset_type: string;
    alt_text: string | null;
    asset_url: string | null;
    preview_url: string | null;
  }>;
}

export interface SitePage {
  id: string;
  sectionId: string;
  title: string;
  slug: string;
  summary: string;
  status: SitePageStatus;
  sortOrder: number;
  updatedAt: string;
}

export interface SiteSection {
  id: string;
  slug: string;
  title: string;
  type: string;
  pages: SitePage[];
}

export interface SiteOverview {
  name: string;
  siteUrl: string | null;
  sections: SiteSection[];
}

export interface SitePageBody {
  /** The Markdown block holding the page body, if the page has one. */
  blockId: string | null;
  markdown: string;
  /** Blocks this editor does not edit; they are kept untouched. */
  otherBlocks: number;
}

export interface SiteImage {
  id: string;
  alt: string;
  url: string;
  isCover: boolean;
}

export const SITE_SLUG_MAX = 120;

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

/** An absolute https URL from configuration, or null. */
export function safeSiteUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * The site's own editor for a page, for pages whose structured blocks only
 * that editor understands. The project's `editorUrl` is one template, or a
 * map from collection slug to template with `*` as the fallback, for sites
 * whose editor addresses differ by collection. `{collection}`, `{entryId}`
 * and `{slug}` are replaced.
 */
export function siteEditorUrl(
  metadata: unknown,
  page: Pick<SitePage, 'id' | 'slug'>,
  collection: string
): string | null {
  const setting = record(metadata).editorUrl;
  const templates = record(setting);
  const template =
    typeof setting === 'string'
      ? setting
      : (templates[collection] ?? templates['*']);
  if (typeof template !== 'string') return null;
  return safeSiteUrl(
    template
      .replaceAll('{collection}', encodeURIComponent(collection))
      .replaceAll('{entryId}', encodeURIComponent(page.id))
      .replaceAll('{slug}', encodeURIComponent(page.slug))
  );
}

function byOrderThenTitle(a: SitePage, b: SitePage) {
  return a.sortOrder - b.sortOrder || a.title.localeCompare(b.title);
}

export function toSitePage(entry: SiteSource['entries'][number]): SitePage {
  return {
    id: entry.id,
    sectionId: entry.collection_id,
    title: entry.title,
    slug: entry.slug,
    summary: entry.summary ?? '',
    status: entry.status,
    sortOrder: entry.sort_order,
    updatedAt: entry.updated_at,
  };
}

export function buildSiteOverview(source: SiteSource): SiteOverview {
  const project = source.binding.canonical_project;
  const sections = source.collections
    .filter((collection) => collection.is_enabled)
    .map((collection) => ({
      id: collection.id,
      slug: collection.slug,
      title: collection.title,
      type: collection.collection_type,
      pages: source.entries
        .filter((entry) => entry.collection_id === collection.id)
        .map(toSitePage)
        .sort(byOrderThenTitle),
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
  return {
    name: project?.display_name ?? '',
    siteUrl: safeSiteUrl(record(project?.metadata).siteUrl),
    sections,
  };
}

export function sitePageBody(
  blocks: SiteSource['blocks'],
  entryId: string
): SitePageBody {
  const own = blocks
    .filter((block) => block.entry_id === entryId)
    .sort((a, b) => a.sort_order - b.sort_order);
  const body = own.find(
    (block) =>
      block.block_type === 'markdown' &&
      typeof record(block.content).markdown === 'string'
  );
  return {
    blockId: body?.id ?? null,
    markdown: body ? String(record(body.content).markdown) : '',
    otherBlocks: own.length - (body ? 1 : 0),
  };
}

/**
 * Whether a section's pages are written as Markdown. A section whose pages
 * carry only other block types belongs to a site with its own content model;
 * the Wiki then edits the page fields and leaves the body to the site editor.
 * A section without any blocks yet uses Markdown, the CMS default.
 */
export function sectionUsesMarkdown(
  source: Pick<SiteSource, 'blocks' | 'entries'>,
  sectionId: string
) {
  const pages = new Set(
    source.entries
      .filter((entry) => entry.collection_id === sectionId)
      .map((entry) => entry.id)
  );
  const types = source.blocks
    .filter((block) => pages.has(block.entry_id))
    .map((block) => block.block_type);
  return types.length === 0 || types.includes('markdown');
}

/** A page with its own structured blocks never gains a Markdown block. */
export function siteBodyEditable(
  source: Pick<SiteSource, 'blocks' | 'entries'>,
  sectionId: string,
  body: Pick<SitePageBody, 'blockId' | 'otherBlocks'>
) {
  if (body.blockId !== null) return true;
  return body.otherBlocks === 0 && sectionUsesMarkdown(source, sectionId);
}

export function sitePageImages(
  source: Pick<SiteSource, 'assets' | 'entries'>,
  entryId: string
): SiteImage[] {
  const entry = source.entries.find((item) => item.id === entryId);
  const cover = record(record(entry?.profile_data).studioMedia).cover;
  return source.assets.flatMap((asset) => {
    const url = asset.preview_url ?? asset.asset_url;
    if (asset.entry_id !== entryId || asset.asset_type !== 'image' || !url)
      return [];
    return [
      {
        id: asset.id,
        alt: asset.alt_text ?? '',
        url,
        isCover: asset.id === cover,
      },
    ];
  });
}

/** A URL path segment for a new page: lowercase words joined by hyphens. */
export function slugifySiteTitle(title: string) {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SITE_SLUG_MAX)
    .replace(/-+$/g, '');
}

/**
 * Moves one page up or down in its section and returns only the pages whose
 * position changes, numbered 0..n-1 so the order is dense afterwards.
 */
export function moveSitePage(
  pages: readonly SitePage[],
  id: string,
  direction: 'up' | 'down'
): Array<{ id: string; sortOrder: number }> {
  const ordered = [...pages].sort(byOrderThenTitle);
  const from = ordered.findIndex((page) => page.id === id);
  const to = direction === 'up' ? from - 1 : from + 1;
  if (from < 0 || to < 0 || to >= ordered.length) return [];
  const [moved] = ordered.splice(from, 1);
  if (moved) ordered.splice(to, 0, moved);
  return ordered.flatMap((page, index) =>
    page.sortOrder === index ? [] : [{ id: page.id, sortOrder: index }]
  );
}

/** The next position at the end of a section. */
export function nextSiteSortOrder(pages: readonly SitePage[]) {
  return pages.reduce((max, page) => Math.max(max, page.sortOrder + 1), 0);
}
