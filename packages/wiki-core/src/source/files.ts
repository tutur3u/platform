import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { extractWikiHeadings } from './headings';
import { wikiRevisionNumberSchema, wikiSourcePathSchema } from './schemas';
import { normalizeWikiPath } from './wikilinks';

/**
 * Markdown files with optional YAML front matter, as used by `.md`
 * import/export and `ttr wiki import`:
 *
 * ---
 * title: Run of show
 * slug: run-of-show        # last path segment; defaults from the file name
 * parent: overview         # parent page path; empty for top level
 * page_id: 11111111-1111-4111-8111-111111111111
 * revision: 4             # base revision of an exported page
 * position: 2
 * icon: list-checks
 * ---
 */
export const wikiFileFrontmatterSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    slug: z.string().trim().max(100).optional(),
    path: z.string().trim().max(807).optional(),
    parent: z.string().trim().max(807).nullish(),
    revision: wikiRevisionNumberSchema.optional(),
    page_id: z.uuid().optional(),
    position: z.number().int().min(-1_000_000).max(1_000_000).optional(),
    icon: z.string().trim().max(64).nullish(),
  })
  .passthrough();

export interface WikiMarkdownFile {
  path: string;
  title: string;
  body: string;
  revision?: number;
  page_id?: string;
  position?: number;
  icon?: string | null;
  frontmatter: Record<string, unknown>;
}

const front = /^---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m;

export function splitWikiFrontmatter(source: string): {
  data: Record<string, unknown>;
  body: string;
} {
  const match = front.exec(source);
  if (match?.index !== 0) return { data: {}, body: source };
  const data = parse(match[1] ?? '') as unknown;
  return {
    data:
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {},
    body: source.slice(match[0].length),
  };
}

/**
 * Parses one Markdown file. `fileName` (e.g. `run-of-show.md`) and
 * `directory` (e.g. `walkthroughs`) supply defaults for slug and parent.
 */
export function parseWikiMarkdownFile(
  source: string,
  {
    fileName = '',
    directory = '',
  }: { fileName?: string; directory?: string } = {}
): WikiMarkdownFile {
  const { data, body } = splitWikiFrontmatter(source.replace(/^﻿/, ''));
  const meta = wikiFileFrontmatterSchema.parse(data);
  const base = fileName.replace(/\.(md|markdown|mdx)$/i, '');
  const isIndex = /^(index|readme)$/i.test(base);
  const dirPath = normalizeWikiPath(directory);
  let path: string;
  if (meta.path) {
    path = wikiSourcePathSchema.safeParse(meta.path).success
      ? meta.path
      : normalizeWikiPath(meta.path);
  } else {
    // `dir/index.md` describes the page `dir` itself.
    const cut = dirPath.lastIndexOf('/');
    const defaultParent = isIndex
      ? cut < 0
        ? ''
        : dirPath.slice(0, cut)
      : dirPath;
    const defaultSlug = isIndex ? dirPath.slice(cut + 1) : base;
    const parent =
      meta.parent != null ? normalizeWikiPath(meta.parent) : defaultParent;
    const slug = normalizeWikiPath(
      (meta.slug || defaultSlug || meta.title || '').replace(/\//g, '-')
    );
    path = slug ? (parent ? `${parent}/${slug}` : slug) : '';
  }
  if (!path)
    throw new Error(`Cannot derive a wiki path for ${fileName || 'file'}`);
  const title = (
    meta.title ||
    extractWikiHeadings(body).find((heading) => heading.depth === 1)?.text ||
    base ||
    path
  ).slice(0, 200);
  return {
    path,
    title,
    body,
    ...(meta.page_id !== undefined && { page_id: meta.page_id }),
    ...(meta.revision !== undefined && { revision: meta.revision }),
    ...(meta.position !== undefined && { position: meta.position }),
    ...(meta.icon !== undefined && { icon: meta.icon }),
    frontmatter: data,
  };
}

/** Serializes a page as a portable `.md` file with front matter. */
export function stringifyWikiMarkdownFile(page: {
  path: string;
  title: string;
  body: string;
  revision?: number;
  page_id?: string;
  position?: number;
  icon?: string | null;
}): string {
  const index = page.path.lastIndexOf('/');
  const meta: Record<string, unknown> = {
    title: page.title,
    ...(normalizeWikiPath(page.path) === page.path
      ? {
          slug: page.path.slice(index + 1),
          parent: index < 0 ? '' : page.path.slice(0, index),
        }
      : { path: page.path }),
  };
  if (page.page_id !== undefined) meta.page_id = page.page_id;
  if (page.revision !== undefined) meta.revision = page.revision;
  if (page.position !== undefined) meta.position = page.position;
  if (page.icon != null) meta.icon = page.icon;
  return `---\n${stringify(meta).trimEnd()}\n---\n${page.body}`;
}

/** File name for a page inside a space export (`a/b/c` -> `a/b/c.md`). */
export function wikiExportFileName(path: string): string {
  return `${path}.md`;
}
