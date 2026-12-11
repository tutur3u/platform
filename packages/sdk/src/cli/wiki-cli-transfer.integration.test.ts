import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createWikiCliHarness,
  type WikiCliHarness,
} from './__tests__/wiki-cli-test-fixtures';
import { ROOT_WORKSPACE_ID } from './workspace-identity';

let cli: WikiCliHarness;

beforeEach(async () => {
  cli = await createWikiCliHarness();
});

afterEach(async () => {
  await cli.close();
});

describe('ttr wiki import and export integration over HTTP', () => {
  it('runs dry-run and --apply imports with message propagation and parent_missing exit code', async () => {
    const dir = join(cli.root, 'docs');
    await mkdir(join(dir, 'guides'), { recursive: true });
    await writeFile(join(dir, 'guides', 'index.md'), '# Guides\n');
    await writeFile(join(dir, 'guides', 'setup.md'), '# Setup\n');

    cli.setHandler((req) => {
      const body = req.jsonBody as {
        dry_run: boolean;
        pages: { path: string }[];
      };
      return {
        json: {
          dry_run: body.dry_run,
          pages: body.pages.map((page, index) => ({
            path: page.path,
            status: !body.dry_run && index === 1 ? 'parent_missing' : 'created',
            page_id: `id-${index}`,
            revision: 1,
          })),
        },
      };
    });

    const dryRun = await cli.invoke(
      'import',
      'handbook',
      dir,
      '--message',
      'Sync docs'
    );
    expect(dryRun.exitCode).toBe(0);
    expect(dryRun.stdout).toBe(
      'Dry run\ncreated\tguides\ncreated\tguides/setup\n'
    );
    expect(cli.recorded[0]?.pathname).toBe(
      '/api/v1/workspaces/ws-default/wiki/spaces/handbook/import'
    );
    expect(cli.recorded[0]?.jsonBody).toMatchObject({
      dry_run: true,
      pages: [
        { path: 'guides', message: 'Sync docs', create_parents: true },
        { path: 'guides/setup', message: 'Sync docs', create_parents: true },
      ],
    });

    const partialFail = await cli.invoke('import', 'handbook', dir, '--apply');
    expect(partialFail.exitCode).toBe(1);
    expect(partialFail.stdout).toBe(
      'Import\ncreated\tguides\nparent_missing\tguides/setup\n'
    );
  });

  it.each(['.', 'public-docs', 'public-docs/batch-002'])(
    'previews a draft converter import from %s and refuses apply without HTTP',
    async (batchPath) => {
      const staging = join(cli.root, 'seed');
      const batch = join(staging, batchPath);
      await mkdir(batch, { recursive: true });
      await writeFile(join(batch, 'setup.md'), '# Setup\n');
      await writeFile(
        join(staging, 'manifest.json'),
        JSON.stringify({ mode: 'public', publishable: false })
      );
      cli.setHandler(() => ({ json: { dry_run: true, pages: [] } }));

      const preview = await cli.invoke('import', 'public-docs', batch);
      expect(preview.exitCode).toBe(0);
      expect(cli.recorded).toHaveLength(1);
      expect(cli.recorded[0]?.jsonBody).toMatchObject({ dry_run: true });

      const apply = await cli.invoke('import', 'public-docs', batch, '--apply');
      expect(apply.exitCode).toBe(1);
      expect(apply.stderr).toContain('Draft Wiki import cannot be applied');
      expect(cli.recorded).toHaveLength(1);
    }
  );

  it('refuses detached draft Markdown before any import request', async () => {
    const batch = join(cli.root, 'detached');
    await mkdir(batch);
    await writeFile(join(batch, 'public.md'), '# Public\n');
    await writeFile(
      join(batch, 'draft.md'),
      '---\naudience: draft\n---\n# Draft\n'
    );

    const apply = await cli.invoke('import', 'public-docs', batch, '--apply');
    expect(apply.exitCode).toBe(1);
    expect(apply.stderr).toContain('Draft Wiki import cannot be applied');
    expect(cli.recorded).toHaveLength(0);
  });

  it.each([
    [ROOT_WORKSPACE_ID, 'public-docs'],
    ['internal', 'public-docs'],
    [ROOT_WORKSPACE_ID, 'lumen'],
    ['internal', 'lumen'],
  ])(
    'requires the approved manifest for an apply in %s/%s',
    async (workspaceId, slug) => {
      const batch = join(cli.root, 'detached-public');
      await mkdir(batch);
      await writeFile(join(batch, 'setup.md'), '# Setup\n');
      cli.setHandler(() => ({ json: { dry_run: true, pages: [] } }));

      const args = ['import', slug, batch, '--workspace', workspaceId];
      expect((await cli.invoke(...args)).exitCode).toBe(0);
      const apply = await cli.invoke(...args, '--apply');
      expect(apply.exitCode).toBe(1);
      expect(apply.stderr).toContain('requires an approved converter manifest');
      expect(cli.recorded).toHaveLength(1);
    }
  );

  it('applies an approved converter batch with its manifest kept in place', async () => {
    const staging = join(cli.root, 'approved');
    const batch = join(staging, 'public-docs', 'batch-001');
    await mkdir(batch, { recursive: true });
    await writeFile(join(batch, 'setup.md'), '# Setup\n');
    const publicImport = {
      approval_sha256: 'a'.repeat(64),
      mode: 'public',
      pages: [{ path: 'setup', sha256: 'b'.repeat(64) }],
      publishable: true,
      source_commit: 'c'.repeat(40),
      space_id: '36adbbd0-0000-4000-8000-000000000000',
      workspace_id: ROOT_WORKSPACE_ID,
    };
    await writeFile(
      join(staging, 'manifest.json'),
      JSON.stringify({ mode: 'public', publishable: true, publicImport })
    );
    cli.setHandler(() => ({ json: { dry_run: false, pages: [] } }));

    const apply = await cli.invoke(
      'import',
      'public-docs',
      batch,
      '--apply',
      '--workspace',
      ROOT_WORKSPACE_ID
    );
    expect(apply.exitCode).toBe(0);
    expect(cli.recorded).toHaveLength(1);
    expect(cli.recorded[0]?.jsonBody).toMatchObject({
      dry_run: false,
      public_manifest: publicImport,
      pages: [{ path: 'setup', create_parents: false }],
    });
  });

  it('aggregates multi-chunk imports into one JSON response', async () => {
    const largeDir = join(cli.root, 'large');
    await mkdir(largeDir);
    const largeBody = '\u0001'.repeat(900_000);
    await writeFile(join(largeDir, 'a.md'), `# A\n\n${largeBody}`);
    await writeFile(join(largeDir, 'b.md'), `# B\n\n${largeBody}`);

    cli.setHandler((req) => {
      const body = req.jsonBody as {
        dry_run: boolean;
        pages: { path: string }[];
      };
      return {
        json: {
          dry_run: body.dry_run,
          pages: body.pages.map((page) => ({
            path: page.path,
            status: 'created',
            page_id: page.path,
            revision: 1,
          })),
        },
      };
    });

    const chunked = await cli.invoke(
      'import',
      'handbook',
      largeDir,
      '--apply',
      '--json'
    );
    expect(chunked.exitCode).toBe(0);
    expect(cli.recorded).toHaveLength(2);
    expect(JSON.parse(chunked.stdout)).toEqual({
      dry_run: false,
      pages: [
        { path: 'a', status: 'created', page_id: 'a', revision: 1 },
        { path: 'b', status: 'created', page_id: 'b', revision: 1 },
      ],
    });
  });

  it('exports paginated pages to disk and reports mid-pagination HTTP errors', async () => {
    const out = join(cli.root, 'exported');
    cli.setHandler((req) =>
      req.query.cursor === 'intro'
        ? {
            json: {
              files: [{ name: 'guides/deploy.md', content: '# Deploy\n' }],
              next_cursor: null,
            },
          }
        : {
            json: {
              files: [{ name: 'intro.md', content: '# Intro\n' }],
              next_cursor: 'intro',
            },
          }
    );

    const ok = await cli.invoke('export', 'handbook', out);
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout).toContain(out);
    expect(ok.stdout).toContain('2');
    await expect(readFile(join(out, 'intro.md'), 'utf8')).resolves.toBe(
      '# Intro\n'
    );
    await expect(readFile(join(out, 'guides/deploy.md'), 'utf8')).resolves.toBe(
      '# Deploy\n'
    );

    const failOut = join(cli.root, 'exported-fail');
    cli.setHandler((req) =>
      req.query.cursor
        ? { status: 500, json: { message: 'Export store unavailable' } }
        : {
            json: {
              files: [{ name: 'intro.md', content: '# Intro\n' }],
              next_cursor: 'intro',
            },
          }
    );

    const failed = await cli.invoke('export', 'handbook', failOut);
    expect(failed.exitCode).toBe(1);
    expect(failed.stderr).toContain('Export store unavailable');
  });
});

it('sends an exported revision with write protection and never retries an older server', async () => {
  const dir = join(cli.root, 'protected');
  await mkdir(dir);
  await writeFile(
    join(dir, 'guide.md'),
    '---\nrevision: 4\npage_id: 11111111-1111-4111-8111-111111111111\n---\n# Edited\n'
  );
  cli.setHandler(() => ({
    status: 400,
    json: { message: 'Unrecognized key: "protection"' },
  }));

  const result = await cli.invoke('import', 'handbook', dir, '--apply');
  expect(result.exitCode).toBe(1);
  expect(cli.recorded).toHaveLength(1);
  expect(cli.recorded[0]?.jsonBody).toMatchObject({
    protection: { overwrite: false, unarchive: false },
    pages: [
      {
        path: 'guide',
        base_revision: 4,
        base_page_id: '11111111-1111-4111-8111-111111111111',
      },
    ],
  });
  expect(result.stderr).toContain('server must support protected Wiki writes');
});

it('uses the exported put base or the caller-supplied revision without a preflight request', async () => {
  const file = join(cli.root, 'guide.md');
  await writeFile(
    file,
    '---\nrevision: 4\npage_id: 11111111-1111-4111-8111-111111111111\n---\n# Guide\n'
  );
  cli.setHandler(() => ({
    status: 409,
    json: {
      path: 'guide',
      status: 'conflict',
      reason: 'revision_mismatch',
      page_id: '11111111-1111-4111-8111-111111111111',
      revision: 5,
    },
  }));

  const withExport = await cli.invoke(
    'put',
    'handbook',
    'guide',
    '--file',
    file,
    '--json'
  );
  expect(withExport.exitCode).toBe(1);
  expect(JSON.parse(withExport.stdout)).toMatchObject({
    status: 'conflict',
    reason: 'revision_mismatch',
  });
  expect(cli.recorded[0]?.jsonBody).toMatchObject({
    base_revision: 4,
    base_page_id: '11111111-1111-4111-8111-111111111111',
    protection: { overwrite: false, unarchive: false },
  });

  const override = await cli.invoke(
    'put',
    'handbook',
    'guide',
    '--file',
    file,
    '--base-revision',
    '5',
    '--overwrite',
    '--unarchive'
  );
  expect(override.exitCode).toBe(1);
  expect(cli.recorded[1]?.jsonBody).toMatchObject({
    base_revision: 5,
    protection: { overwrite: true, unarchive: true },
  });
  expect(cli.recorded[1]?.jsonBody).not.toHaveProperty('base_page_id');
  expect(cli.recorded.map(({ method }) => method)).toEqual(['PUT', 'PUT']);
});

it.each([false, true])(
  'preserves moved ancestor refusals across three chunks (apply=%s)',
  async (apply) => {
    const dir = join(cli.root, 'moved-guide');
    await mkdir(dir);
    const exportedId = 'd9dabae2-d044-4632-90bf-5886a452cdfe';
    // JSON escapes these bytes, so any two large files exceed the chunk limit.
    const largeBody = '\u0001'.repeat(900_000);
    const paths = [
      'guide',
      'guide/child',
      'guide/child/grandchild',
      'guidebook/branch/leaf/other',
    ];
    for (const [index, path] of paths.entries()) {
      const base = index === 0 ? `revision: 4\npage_id: ${exportedId}\n` : '';
      await writeFile(
        join(dir, `page-${index}.md`),
        `---\npath: ${path}\n${base}---\n# Page\n${index < 3 ? largeBody : ''}`
      );
    }

    cli.setHandler((request) => {
      const body = request.jsonBody as {
        dry_run: boolean;
        pages: { path: string; create_parents: boolean }[];
      };
      return {
        json: {
          dry_run: body.dry_run,
          pages: body.pages.map(({ path, create_parents }) => {
            if (path === 'guide') {
              return {
                path,
                status: 'conflict',
                reason: 'page_mismatch',
                page_id: null,
                revision: null,
              };
            }
            // This fixture has no live parents for later pages in the request.
            return {
              path,
              status: create_parents ? 'created' : 'parent_missing',
              page_id: create_parents ? path : null,
              revision: create_parents ? 1 : null,
            };
          }),
        },
      };
    });

    const result = await cli.invoke(
      'import',
      'handbook',
      dir,
      '--json',
      ...(apply ? ['--apply'] : [])
    );
    expect(result.exitCode).toBe(apply ? 1 : 0);
    expect(result.stderr).toBe('');
    expect(cli.recorded).toHaveLength(3);
    expect(cli.recorded.map(({ jsonBody }) => jsonBody)).toMatchObject([
      {
        dry_run: !apply,
        pages: [
          { path: paths[0], base_page_id: exportedId, create_parents: true },
        ],
      },
      { dry_run: !apply, pages: [{ path: paths[1], create_parents: false }] },
      {
        dry_run: !apply,
        pages: [
          { path: paths[2], create_parents: false },
          { path: paths[3], create_parents: true },
        ],
      },
    ]);
    expect(JSON.parse(result.stdout)).toMatchObject({
      dry_run: !apply,
      pages: [
        { path: paths[0], status: 'conflict', reason: 'page_mismatch' },
        { path: paths[1], status: 'parent_missing' },
        { path: paths[2], status: 'parent_missing' },
        { path: paths[3], status: 'created' },
      ],
    });
  }
);
