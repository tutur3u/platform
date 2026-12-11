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
import { PUT as putPage } from './spaces/[space]/pages/route';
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

async function submit(input: object, flags = protection, dryRun = false) {
  const response = await importPages(
    request('spaces/guide/import', {
      method: 'POST',
      body: {
        dry_run: dryRun,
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
      const identity = searchParams.get('id');
      if (identity) {
        const ids = identity.startsWith('in.(')
          ? identity.slice(4, -1).split(',')
          : [identity.slice(3)];
        return Response.json(
          [...rows.values()].filter((row) => ids.includes(row.id))
        );
      }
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

const exportedId = 'd9dabae2-d044-4632-90bf-5886a452cdfe';
const exported = { base_page_id: exportedId, base_revision: page.revision };

it.each([null, created])(
  'refuses moved exports in preview, import, and put (archive timestamp %s)',
  async (archived_at) => {
    const { saves } = mockSaves([
      { ...page, id: exportedId, path: 'new-path', archived_at },
    ]);
    const input = {
      ...exported,
      path: 'old-parent/child',
      create_parents: true,
    };
    for (const dryRun of [true, false])
      await expect(submit(input, protection, dryRun)).resolves.toMatchObject({
        pages: [
          { path: input.path, status: 'conflict', reason: 'page_mismatch' },
        ],
      });
    const response = await putPage(
      request('spaces/guide/pages', {
        method: 'PUT',
        body: { ...defaultPut, ...input, protection },
      }),
      context()
    );
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      reason: 'page_mismatch',
    });
    expect(saves).toEqual([]);
  }
);

it('refuses a changed existing page backed by a different exported ID', async () => {
  const { saves } = mockSaves([page]);
  await expect(
    submit({ ...exported, body: 'foreign edit' })
  ).resolves.toMatchObject({
    pages: [{ status: 'conflict', reason: 'page_mismatch' }],
  });
  expect(saves).toEqual([]);
});

it('allows exported identities to be imported into a fresh space', async () => {
  const { saves } = mockSaves();
  for (const dryRun of [true, false])
    await expect(submit(exported, protection, dryRun)).resolves.toMatchObject({
      pages: [{ status: 'created' }],
    });
  expect(saves).toEqual([{ path: page.path, base: null, createOnly: true }]);
});
