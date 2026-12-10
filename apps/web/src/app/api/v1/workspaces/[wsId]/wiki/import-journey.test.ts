import { beforeEach, expect, it } from 'vitest';
import {
  context,
  created,
  defaultPut,
  page,
  queryFor,
  request,
  rpcRequests,
  setWikiFixture,
  wikiFixtureMocks,
} from './_wiki-route-test-fixtures';
import { POST as importPages } from './spaces/[space]/import/route';

const mocks = wikiFixtureMocks();

beforeEach(() => {
  setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
});

function submit(body: object) {
  return importPages(
    request('spaces/guide/import', { method: 'POST', body }),
    context()
  );
}

it('refuses duplicate destinations before applying any part of an import', async () => {
  const response = await submit({
    dry_run: false,
    pages: [
      { ...defaultPut, path: 'unrelated' },
      defaultPut,
      { ...defaultPut, title: 'Conflicting title' },
    ],
  });

  expect(response.status).toBe(400);
  await expect(response.json()).resolves.toEqual({
    message: 'Import contains duplicate page paths',
  });
  expect(rpcRequests()).toHaveLength(0);
});

it('blocks restoring a child until its archived parent is explicitly restored', async () => {
  const parent = { ...page, path: 'guide', archived_at: created };
  const child = {
    ...parent,
    id: 'archived-child',
    revision: 4,
    path: 'guide/child',
  };
  setWikiFixture({ pages: [parent, child] });
  const childInput = { ...defaultPut, path: child.path, create_parents: true };
  const parentInput = { ...defaultPut, path: parent.path };

  const preview = await submit({ pages: [childInput] });
  expect(preview.status).toBe(200);
  await expect(preview.json()).resolves.toMatchObject({
    pages: [
      {
        path: child.path,
        page_id: child.id,
        revision: child.revision,
        status: 'parent_missing',
      },
    ],
  });

  const withParent = await submit({ pages: [childInput, parentInput] });
  expect(withParent.status).toBe(200);
  await expect(withParent.json()).resolves.toMatchObject({
    pages: [
      { path: parent.path, status: 'updated' },
      { path: child.path, status: 'updated' },
    ],
  });
  expect(rpcRequests()).toHaveLength(0);
});

it('preserves existing revision receipts when previewing an identical re-import', async () => {
  const anotherPage = {
    ...page,
    id: 'another-page',
    path: 'details',
    revision: 7,
    icon: 'book',
  };
  setWikiFixture({ pages: [page, anotherPage] });
  const pages = [
    { ...defaultPut, title: `  ${defaultPut.title}  ` },
    { ...defaultPut, path: anotherPage.path, icon: anotherPage.icon },
  ];

  const response = await submit({ pages });
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    dry_run: true,
    pages: [page, anotherPage].map(({ path, id, revision }) => ({
      status: 'unchanged',
      path,
      page_id: id,
      revision,
    })),
  });
  expect(rpcRequests()).toHaveLength(0);
});

it('finds existing pages beyond the first import lookup batch', async () => {
  const stored = Array.from({ length: 12 }, (_, index) => ({
    ...page,
    id: `page-${index}`,
    path: `page-${index}-${'a'.repeat(700)}`,
    revision: index + 1,
  }));
  setWikiFixture({ pages: stored });
  const response = await submit({
    pages: stored.map(({ path }) => ({ ...defaultPut, path })),
  });

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    pages: stored.map(({ path, id, revision }) => ({
      status: 'unchanged',
      path,
      page_id: id,
      revision,
    })),
  });
  const lookups = mocks.transport.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter(({ pathname }) => pathname.endsWith('/wiki_pages'));
  expect(lookups).toHaveLength(3);
  for (const { searchParams } of lookups) {
    expect(searchParams.get('space_id')).toBe('eq.visible');
  }
  expect(rpcRequests()).toHaveLength(0);
});

it('requires edit permission for the import preview in a readable space', async () => {
  setWikiFixture({ roles: [{ space_id: 'visible', role: 'viewer' }] });
  const denied = await submit({ pages: [defaultPut] });

  expect(denied.status).toBe(403);
  expect(queryFor('wiki_pages')).toBeUndefined();

  setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
  const allowed = await submit({ pages: [defaultPut] });

  expect(allowed.status).toBe(200);
  await expect(allowed.json()).resolves.toMatchObject({ dry_run: true });
  expect(rpcRequests()).toHaveLength(0);
});

it('previews refusal reasons and treats identical stale content as unchanged', async () => {
  setWikiFixture({
    pages: [
      page,
      { ...page, id: 'archived', path: 'removed', archived_at: created },
      { ...page, id: 'unchanged', path: 'same', revision: 7 },
      { ...page, id: 'changed', path: 'stale', revision: 7 },
    ],
  });
  const response = await submit({
    protection: { overwrite: false, unarchive: false },
    pages: [
      { ...defaultPut, body: 'local edit' },
      { ...defaultPut, path: 'removed' },
      { ...defaultPut, path: 'same', base_revision: 3 },
      { ...defaultPut, path: 'stale', body: 'local edit', base_revision: 3 },
    ],
  });
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    pages: [
      { status: 'conflict', reason: 'base_revision_required' },
      { status: 'conflict', reason: 'archived' },
      { status: 'unchanged' },
      { status: 'conflict', reason: 'revision_mismatch' },
    ],
  });
  expect(rpcRequests()).toHaveLength(0);
});
