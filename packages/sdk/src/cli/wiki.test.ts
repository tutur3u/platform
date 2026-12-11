import {
  MAX_WIKI_IMPORT_BYTES,
  wikiImportSchema,
  wikiJsonByteLength,
} from '@tuturuuu/wiki-core/source/schemas';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from './args';
import { isDelegatedCommand } from './delegated-commands';
import { parseWikiCommand } from './wiki';
import {
  chunkWikiImport,
  downloadWikiExport,
  planWikiDirectoryImport,
  writeWikiExport,
} from './wiki-files';

let root: string | undefined;
async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'ttr-wiki-'));
  return root;
}

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

function parse(argv: string[]) {
  const { positionals, flags } = parseArgs(argv);
  return parseWikiCommand(positionals, flags);
}

describe('ttr wiki', () => {
  it('registers the command and parses nested page paths, a file and put metadata', () => {
    expect(isDelegatedCommand('wiki')).toBe(true);
    expect(
      parse([
        'put',
        'guide',
        'operations/runbook',
        '--file',
        'run.md',
        '--title',
        'Runbook',
        '--create-parents',
        '--message',
        'Add checklist',
        '--workspace',
        'personal',
      ])
    ).toEqual({
      action: 'put',
      slug: 'guide',
      path: 'operations/runbook',
      file: 'run.md',
      title: 'Runbook',
      createParents: true,
      message: 'Add checklist',
      protection: { overwrite: false, unarchive: false },
    });
    expect(parse(['get', 'guide', 'operations/runbook', '--md'])).toMatchObject(
      { markdown: true }
    );
    expect(() => parse(['put', 'guide', 'operations/runbook'])).toThrow(
      'Usage:'
    );
    expect(() => parse(['get', 'guide', '../escape'])).toThrow();
    expect(() => parse(['import', 'guide', 'docs', '--apply=false'])).toThrow(
      'does not take a value'
    );
    expect(
      parse([
        'create-space',
        'guide',
        '--title',
        'Guide',
        '--visibility',
        'authenticated',
      ])
    ).toMatchObject({ input: { visibility: 'authenticated' } });
  });

  it('previews a single recursive import, parsing front matter in parents-first order', async () => {
    const dir = await fixture();
    await mkdir(join(dir, 'Operations'));
    await writeFile(
      join(dir, 'Operations', 'Runbook.md'),
      '---\ntitle: Kịch bản\nposition: 7\nicon: book\n---\n# Kịch bản'
    );
    await writeFile(join(dir, 'Operations', 'index.md'), '# Handbook');
    await writeFile(join(dir, 'ignore.txt'), 'skip');
    await symlink(join(dir, 'Operations'), join(dir, 'alias'));
    const plan = await planWikiDirectoryImport(dir, {
      message: 'Initial import',
    });
    expect(plan).toEqual({
      dry_run: true,
      pages: [
        {
          path: 'operations',
          title: 'Handbook',
          body: '# Handbook',
          create_parents: true,
          message: 'Initial import',
        },
        {
          path: 'operations/runbook',
          title: 'Kịch bản',
          body: '# Kịch bản',
          position: 7,
          icon: 'book',
          create_parents: true,
          message: 'Initial import',
        },
      ],
    });
    await expect(
      planWikiDirectoryImport(dir, { apply: true })
    ).resolves.toMatchObject({ dry_run: false });
    await writeFile(
      join(dir, 'dup.md'),
      '---\npath: operations/runbook\n---\nDuplicate'
    );
    await expect(planWikiDirectoryImport(dir)).rejects.toThrow(
      'Duplicate wiki path'
    );
  });

  it('writes canonical export paths without overwriting or following symlinks', async () => {
    const dir = await fixture();
    const out = join(dir, 'out');
    await writeWikiExport(out, [{ name: 'team/guide.md', content: '# Guide' }]);
    await expect(readFile(join(out, 'team/guide.md'), 'utf8')).resolves.toBe(
      '# Guide'
    );
    await expect(
      writeWikiExport(out, [{ name: '../outside.md', content: 'escape' }])
    ).rejects.toThrow('Invalid file');
    await expect(
      writeWikiExport(out, [{ name: 'team/guide.md', content: 'replace' }])
    ).rejects.toMatchObject({ code: 'EEXIST' });
    await symlink(dir, join(out, 'link'));
    await expect(
      writeWikiExport(out, [{ name: 'link/outside.md', content: 'escape' }])
    ).rejects.toThrow();
    await expect(
      readFile(join(dir, 'outside.md'), 'utf8')
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('ttr wiki transfer limits', () => {
  it('splits JSON-escaped page data into requests below the import byte limit', () => {
    const input = {
      dry_run: false,
      pages: Array.from({ length: 3 }, (_, index) => ({
        path: `page-${index}`,
        title: 'Kịch bản',
        create_parents: true,
        body: '\u0001'.repeat(850_000),
      })),
    };
    expect(wikiImportSchema.safeParse(input).success).toBe(false);
    const chunks = [...chunkWikiImport(input)];
    expect(chunks).toHaveLength(3);
    expect(chunks.flatMap(({ pages }) => pages)).toEqual(input.pages);
    for (const payload of chunks) {
      expect(payload.dry_run).toBe(false);
      expect(wikiJsonByteLength(payload)).toBeLessThanOrEqual(
        MAX_WIKI_IMPORT_BYTES
      );
      expect(wikiImportSchema.safeParse(payload).success).toBe(true);
    }
  });

  it('reserves space to turn off parent creation in an import chunk', () => {
    const page = {
      path: 'guide',
      title: 'Guide',
      body: '\u0001'.repeat(600_000),
      create_parents: true,
    };
    const child = { ...page, path: 'guide/child' };
    const input = { dry_run: false, pages: [page, child] };
    const remaining = MAX_WIKI_IMPORT_BYTES - wikiJsonByteLength(input);
    child.body +=
      '\u0001'.repeat(Math.floor(remaining / 6)) + 'x'.repeat(remaining % 6);
    expect(wikiJsonByteLength(input)).toBe(MAX_WIKI_IMPORT_BYTES);
    expect(wikiImportSchema.safeParse(input).success).toBe(true);

    const chunks = [...chunkWikiImport(input)];
    expect(chunks.flatMap(({ pages }) => pages)).toEqual(input.pages);
    for (const chunk of chunks) {
      expect(
        wikiJsonByteLength({
          ...chunk,
          pages: chunk.pages.map((entry) => ({
            ...entry,
            create_parents: false,
          })),
        })
      ).toBeLessThanOrEqual(MAX_WIKI_IMPORT_BYTES);
    }
  });

  it('follows export cursors until the final page and writes each file', async () => {
    const out = await fixture();
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({
        files: [{ name: 'guide.md', content: 'Guide' }],
        next_cursor: 'guide',
      })
      .mockResolvedValueOnce({
        files: [{ name: 'guide/intro.md', content: 'Intro' }],
        next_cursor: null,
      });
    await expect(downloadWikiExport(out, fetchPage)).resolves.toBe(2);
    expect(fetchPage.mock.calls).toEqual([[undefined], ['guide']]);
    await expect(readFile(join(out, 'guide.md'), 'utf8')).resolves.toBe(
      'Guide'
    );
    await expect(readFile(join(out, 'guide/intro.md'), 'utf8')).resolves.toBe(
      'Intro'
    );
  });

  it('rejects a repeated export cursor before writing that response', async () => {
    const out = await fixture();
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({
        files: [{ name: 'guide.md', content: '' }],
        next_cursor: 'guide',
      })
      .mockResolvedValueOnce({
        files: [{ name: 'extra.md', content: '' }],
        next_cursor: 'guide',
      });
    await expect(downloadWikiExport(out, fetchPage)).rejects.toThrow(
      'Invalid Wiki export cursor'
    );
    await expect(readFile(join(out, 'extra.md'), 'utf8')).rejects.toMatchObject(
      { code: 'ENOENT' }
    );
  });
});
