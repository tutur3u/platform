import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  context,
  created,
  defaultPut,
  page,
  request,
  setWikiFixture,
  wikiFixtureMocks,
} from './_wiki-route-test-fixtures';
import { POST as importPages } from './spaces/[space]/import/route';

const mocks = wikiFixtureMocks();
const protection = { overwrite: false, unarchive: false };
type StoredPage = Omit<typeof page, 'archived_at'> & {
  archived_at: string | null;
};

beforeEach(() => {
  setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
  vi.stubEnv('NODE_ENV', 'production');
  for (const key of [
    'PLATFORM_DATABASE_URL',
    'POSTGRES_URL',
    'DATABASE_URL',
    'DIRECT_URL',
  ])
    vi.stubEnv(key, undefined);
});

afterEach(() => vi.unstubAllEnvs());

async function submit(input: object, flags = protection) {
  const response = await importPages(
    request('spaces/guide/import', {
      method: 'POST',
      body: {
        dry_run: false,
        protection: flags,
        pages: [{ ...defaultPut, ...input }],
      },
    }),
    context()
  );
  expect(response.status).toBe(200);
  return response.json();
}

function mockSaves(initial: StoredPage[] = [], synchronizeReads = false) {
  const original = mocks.transport.getMockImplementation();
  const rows = new Map(initial.map((row) => [row.path, row]));
  const saves: { path: string; base: number | null; createOnly: boolean }[] =
    [];
  let reads = 0;
  let release: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  mocks.transport.mockImplementation(async (raw, init) => {
    const { pathname, searchParams } = new URL(String(raw));
    if (pathname.endsWith('/wiki_pages')) {
      expect(searchParams.get('space_id')).toBe('eq.visible');
      const filter = searchParams.get('path') ?? '';
      const paths = filter.startsWith('in.(')
        ? filter.slice(4, -1).split(',')
        : [filter.slice(3)];
      const snapshot = paths.flatMap((path) => {
        const row = rows.get(path);
        return row ? [row] : [];
      });
      if (synchronizeReads) {
        if (++reads === 2) release();
        await ready;
      }
      return Response.json(snapshot);
    }
    if (!pathname.endsWith('/rpc/wiki_put_page')) return original!(raw, init);
    const args = JSON.parse(String(init?.body));
    const path = args.p_path as string;
    const base = args.p_base_revision as number | null;
    const createOnly = args.p_create_only === true;
    saves.push({ path, base, createOnly });
    const current = rows.get(path);
    const receipt = (status: string, row?: StoredPage) =>
      Response.json([
        {
          status,
          page_id: row?.id ?? null,
          revision: row?.revision ?? null,
        },
      ]);

    if (current && createOnly)
      return receipt(
        current.archived_at ? 'parent_missing' : 'unchanged',
        current
      );
    if (base !== null && current?.revision !== base)
      return receipt('conflict', current);
    const parent = path.includes('/')
      ? rows.get(path.slice(0, path.lastIndexOf('/')))
      : null;
    if (path.includes('/') && parent?.archived_at !== null)
      return receipt('parent_missing');

    const next = {
      ...page,
      path,
      title: args.p_title,
      body_md: args.p_body_md,
      icon: args.p_icon,
      revision: (current?.revision ?? 0) + 1,
    };
    rows.set(path, next);
    return receipt(current ? 'updated' : 'created', next);
  });
  return { rows, saves };
}

it('refuses a stale revision and leaves an identical stale import unchanged', async () => {
  const { saves } = mockSaves([page]);
  await expect(
    submit({ body: 'stale edit', base_revision: 1 })
  ).resolves.toMatchObject({
    pages: [{ status: 'conflict', reason: 'revision_mismatch' }],
  });
  await expect(submit({ base_revision: 1 })).resolves.toMatchObject({
    pages: [{ status: 'unchanged', revision: page.revision }],
  });
  expect(saves).toEqual([]);
});

it('refuses an observed archived page unless unarchive is explicit', async () => {
  const { saves } = mockSaves([{ ...page, archived_at: created }]);
  const input = { body: 'replacement', base_revision: page.revision };
  await expect(
    submit(input, { overwrite: true, unarchive: false })
  ).resolves.toMatchObject({
    pages: [{ status: 'conflict', reason: 'archived' }],
  });
  expect(saves).toEqual([]);
  await expect(
    submit(input, { overwrite: false, unarchive: true })
  ).resolves.toMatchObject({
    pages: [{ status: 'updated' }],
  });
  expect(saves).toEqual([
    { path: page.path, base: page.revision, createOnly: false },
  ]);
});

it('turns the losing create-only RPC result into a refusal after both reads see an empty path', async () => {
  const { saves, rows } = mockSaves([], true);
  const results = await Promise.all([
    submit({ body: 'first' }),
    submit({ body: 'second' }),
  ]);
  expect(results.flatMap(({ pages }) => pages)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ status: 'created' }),
      expect.objectContaining({ status: 'conflict', reason: 'path_exists' }),
    ])
  );
  expect(saves).toEqual(
    Array(2).fill({ path: page.path, base: null, createOnly: true })
  );
  expect(['first', 'second']).toContain(rows.get(page.path)?.body_md);
  expect(rows.get(page.path)?.revision).toBe(1);
});

it('lets exactly one of two imports write when both reads see the same base', async () => {
  const { saves, rows } = mockSaves([page], true);
  const results = await Promise.all([
    submit({ body: 'first', base_revision: page.revision }),
    submit({ body: 'second', base_revision: page.revision }),
  ]);
  expect(results.flatMap(({ pages }) => pages)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ status: 'updated' }),
      expect.objectContaining({
        status: 'conflict',
        reason: 'revision_mismatch',
      }),
    ])
  );
  expect(saves).toEqual(
    Array(2).fill({ path: page.path, base: page.revision, createOnly: false })
  );
  expect(rows.get(page.path)?.revision).toBe(page.revision + 1);
});

it('creates a missing ancestor with create-only, then retries the child with create-only', async () => {
  const { saves, rows } = mockSaves();
  const path = 'parent/child';
  await expect(submit({ path, create_parents: true })).resolves.toMatchObject({
    pages: [{ status: 'created' }],
  });
  expect(saves).toEqual(
    [path, 'parent', path].map((target) => ({
      path: target,
      base: null,
      createOnly: true,
    }))
  );
  expect(rows.get('parent')?.body_md).toBe('');
});
