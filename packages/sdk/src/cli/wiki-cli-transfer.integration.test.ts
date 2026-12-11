import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createWikiCliHarness,
  type WikiCliHarness,
} from './__tests__/wiki-cli-test-fixtures';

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
