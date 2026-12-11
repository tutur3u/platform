import type { WikiExportResponse } from '@tuturuuu/internal-api/wiki';
import { parseWikiMarkdownFile } from '@tuturuuu/wiki-core/source/files';
import { isManagedPublicWikiSlug } from '@tuturuuu/wiki-core/source/public-import';
import {
  MAX_WIKI_IMPORT_BYTES,
  type WikiImport,
  type WikiWriteProtection,
  wikiImportPayloadSchema,
  wikiJsonByteLength,
  wikiPublicImportManifestSchema,
  type WikiPublicImportManifest,
  wikiSourcePathSchema,
} from '@tuturuuu/wiki-core/source/schemas';
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

export async function readWikiMarkdown(file: string, directory = '') {
  return parseWikiMarkdownFile(await readFile(file, 'utf8'), {
    directory,
    fileName: basename(file),
  });
}

async function assertPublishableImport(
  root: string,
  requireApprovedManifest: boolean
) {
  // Converter batches are either the space directory or its batch-NNN children.
  const spaceDir = /^batch-[0-9]{3}$/u.test(basename(root))
    ? dirname(root)
    : root;
  const directories = isManagedPublicWikiSlug(basename(spaceDir))
    ? new Set([root, spaceDir, dirname(spaceDir)])
    : [root];

  let proof: WikiPublicImportManifest | undefined;
  for (const directory of directories) {
    let source: string;
    try {
      source = await readFile(join(directory, 'manifest.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const manifest: unknown = JSON.parse(source);
    if (!manifest || typeof manifest !== 'object') continue;
    const publishable =
      'publishable' in manifest ? manifest.publishable : undefined;
    if (
      publishable === false ||
      ('mode' in manifest && manifest.mode === 'public' && publishable !== true)
    ) {
      throw new Error(
        'Draft Wiki import cannot be applied. Stage an approved corpus.'
      );
    }
    if (
      'mode' in manifest &&
      manifest.mode === 'public' &&
      publishable === true
    ) {
      if (!('publicImport' in manifest)) continue;
      if (proof) throw new Error('More than one public Wiki import manifest');
      proof = wikiPublicImportManifestSchema.parse(manifest.publicImport);
    }
  }
  if (requireApprovedManifest && !proof) {
    throw new Error(
      'Applying to a root publication space requires an approved converter manifest.'
    );
  }
  return proof;
}

export async function planWikiDirectoryImport(
  directory: string,
  {
    apply = false,
    message,
    protection,
    requireApprovedManifest = false,
  }: {
    apply?: boolean;
    message?: string;
    protection?: WikiWriteProtection;
    requireApprovedManifest?: boolean;
  } = {}
): Promise<WikiImport> {
  const root = await realpath(directory);
  const proof = apply
    ? await assertPublishableImport(root, requireApprovedManifest)
    : undefined;
  const pages: WikiImport['pages'] = [];
  const paths = new Map<string, string>();

  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(file);
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const { frontmatter, revision, page_id, ...page } =
          await readWikiMarkdown(
            file,
            relative(root, dir).split(sep).join('/')
          );
        if (apply && frontmatter.audience === 'draft')
          throw new Error(
            'Draft Wiki import cannot be applied. Stage an approved corpus.'
          );
        const existing = paths.get(page.path);
        if (existing) {
          throw new Error(
            `Duplicate wiki path "${page.path}" in ${existing} and ${file}`
          );
        }
        paths.set(page.path, file);
        pages.push({
          ...page,
          create_parents: !proof && !requireApprovedManifest,
          ...(protection &&
            revision !== undefined && {
              base_revision: revision,
              ...(page_id !== undefined && { base_page_id: page_id }),
            }),
          ...(message !== undefined && { message }),
        });
        if (pages.length > 200)
          throw new Error('Wiki import supports up to 200 Markdown files');
      }
    }
  }

  await walk(root);
  pages.sort(
    (a, b) =>
      a.path.split('/').length - b.path.split('/').length ||
      a.path.localeCompare(b.path, 'en')
  );
  return wikiImportPayloadSchema.parse({
    dry_run: !apply,
    ...(protection && { protection }),
    ...(proof && { public_manifest: proof }),
    pages,
  });
}

export function* chunkWikiImport(input: WikiImport): Generator<WikiImport> {
  const dry_run = input.dry_run ?? true;
  const envelope = {
    dry_run,
    ...(input.protection && { protection: input.protection }),
    ...(input.public_manifest && { public_manifest: input.public_manifest }),
  };
  const overhead = wikiJsonByteLength({ ...envelope, pages: [] });
  let bytes = overhead;
  let pages: WikiImport['pages'] = [];
  for (const page of input.pages) {
    // Later chunks can disable parent creation, and false takes one more byte.
    const pageBytes = wikiJsonByteLength(
      page.create_parents ? { ...page, create_parents: false } : page
    );
    if (pageBytes + overhead > MAX_WIKI_IMPORT_BYTES) {
      throw new Error(
        `Wiki page exceeds the import request limit: ${page.path}`
      );
    }
    if (bytes + pageBytes + (pages.length ? 1 : 0) > MAX_WIKI_IMPORT_BYTES) {
      yield { ...envelope, pages };
      pages = [];
      bytes = overhead;
    }
    bytes += pageBytes + (pages.length ? 1 : 0);
    pages.push(page);
  }
  if (pages.length) yield { ...envelope, pages };
}

export async function downloadWikiExport(
  outDir: string,
  fetchPage: (cursor?: string) => Promise<WikiExportResponse>
) {
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let count = 0;
  for (;;) {
    const { files, next_cursor } = await fetchPage(cursor);
    if (
      next_cursor != null &&
      (!files.length ||
        !wikiSourcePathSchema.safeParse(next_cursor).success ||
        cursors.has(next_cursor))
    )
      throw new Error('Invalid Wiki export cursor');
    await writeWikiExport(outDir, files);
    count += files.length;
    if (next_cursor == null) return count;
    cursors.add(next_cursor);
    cursor = next_cursor;
  }
}

async function assertRealDirectory(path: string) {
  if (!(await lstat(path)).isDirectory())
    throw new Error(`Expected a directory at ${path}`);
}

export async function writeWikiExport(
  outDir: string,
  files: readonly { name: string; content: string }[]
) {
  const names = new Set<string>();
  const entries = files.map(({ name, content }) => {
    if (
      typeof content !== 'string' ||
      !name.endsWith('.md') ||
      !wikiSourcePathSchema.safeParse(name.slice(0, -3)).success ||
      names.has(name)
    ) {
      throw new Error('Invalid file in the Wiki export');
    }
    names.add(name);
    return { name, content };
  });

  const root = resolve(outDir);
  await mkdir(root, { recursive: true });
  await assertRealDirectory(root);
  for (const { name, content } of entries) {
    const path = join(root, name);
    let directory = root;
    for (const part of dirname(name).split('/')) {
      if (part === '.') continue;
      directory = join(directory, part);
      await mkdir(directory, { recursive: true });
      await assertRealDirectory(directory);
    }
    await writeFile(path, content, { encoding: 'utf8', flag: 'wx' });
  }
}
