import { describe, expect, it } from 'vitest';
import {
  context,
  page,
  queryFor,
  request,
  rpcRequests,
  setWikiFixture,
  wikiFixtureMocks,
} from './_wiki-route-test-fixtures';
import { POST as archive } from './spaces/[space]/page/archive/route';
import { POST as move } from './spaces/[space]/page/move/route';
import { POST as restore } from './spaces/[space]/page/restore/route';
import { POST as reorder } from './spaces/[space]/reorder/route';

const mocks = wikiFixtureMocks();

function grantEditor() {
  setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
}

describe('Wiki revision restore', () => {
  const revision = {
    revision: 1,
    page_id: page.id,
    title: 'Earlier handbook',
    body_md: '# Earlier handbook\n\nOriginal text',
  };

  function restoreRequest(baseRevision: number) {
    return request('spaces/guide/page/restore?path=overview', {
      method: 'POST',
      body: { revision: 1, base_revision: baseRevision },
    });
  }

  it('saves historical content at the current path and preserves the stale revision status', async () => {
    grantEditor();
    const fallback = mocks.transport.getMockImplementation()!;
    const save = [
      { status: 'updated', revision: 3, page_id: page.id },
      { status: 'conflict', revision: 3, page_id: page.id },
    ];
    mocks.transport.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/wiki_page_revisions'))
        return Response.json([revision]);
      if (path.endsWith('/rpc/wiki_put_page'))
        return Response.json([save.shift()]);
      return fallback(url, init);
    });

    const restored = await restore(restoreRequest(2), context());
    expect(restored.status).toBe(200);
    await expect(restored.json()).resolves.toMatchObject({
      path: 'overview',
      status: 'updated',
      page_id: page.id,
      revision: 3,
    });
    const stale = await restore(restoreRequest(1), context());
    expect(stale.status).toBe(409);
    await expect(stale.json()).resolves.toMatchObject({
      path: 'overview',
      status: 'conflict',
      page_id: page.id,
      revision: 3,
    });

    const revisionQuery = queryFor('wiki_page_revisions');
    expect(revisionQuery?.get('wiki_pages.space_id')).toBe('eq.visible');
    expect(revisionQuery?.get('page_id')).toBe(`eq.${page.id}`);
    expect(revisionQuery?.get('revision')).toBe('eq.1');
    const writes = rpcRequests().map(([url, init]) => ({
      rpc: new URL(String(url)).pathname,
      args: JSON.parse(String(init?.body)),
    }));
    const write = {
      rpc: '/rest/v1/rpc/wiki_put_page',
      args: {
        p_space_id: 'visible',
        p_path: page.path,
        p_title: revision.title,
        p_body_md: revision.body_md,
        p_actor: 'actor',
        p_message: 'Restored revision 1',
      },
    };
    expect(writes).toMatchObject([
      { ...write, args: { ...write.args, p_base_revision: 2 } },
      { ...write, args: { ...write.args, p_base_revision: 1 } },
    ]);
  });

  it('returns 404 for a missing historical revision without saving anything', async () => {
    grantEditor();
    const fallback = mocks.transport.getMockImplementation()!;
    mocks.transport.mockImplementation((url, init) =>
      new URL(String(url)).pathname.endsWith('/wiki_page_revisions')
        ? Promise.resolve(Response.json([]))
        : fallback(url, init)
    );

    const response = await restore(restoreRequest(2), context());
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      message: 'Wiki revision not found',
    });
    expect(rpcRequests()).toHaveLength(0);
  });
});

describe('Wiki tree mutations', () => {
  it.each([
    ['conflict', 409],
    ['path_taken', 409],
    ['parent_missing', 422],
    ['invalid', 422],
  ])('returns %s from a single atomic move', async (status, httpStatus) => {
    grantEditor();
    const fallback = mocks.transport.getMockImplementation()!;
    mocks.transport.mockImplementation((url, init) =>
      new URL(String(url)).pathname.endsWith('/rpc/wiki_move_page')
        ? Promise.resolve(Response.json([{ status, path: page.path }]))
        : fallback(url, init)
    );

    const response = await move(
      request('spaces/guide/page/move?path=overview', {
        method: 'POST',
        body: {
          to_path: status === 'invalid' ? 'overview/child' : 'docs/overview',
          base_revision: 2,
        },
      }),
      context()
    );
    expect(response.status).toBe(httpStatus);
    await expect(response.json()).resolves.toEqual({ status, path: page.path });
    expect(
      mocks.transport.mock.calls
        .filter(([, init]) => init?.method !== 'GET')
        .map(([url, init]) => ({
          path: new URL(String(url)).pathname,
          method: init?.method,
        }))
    ).toEqual([{ path: '/rest/v1/rpc/wiki_move_page', method: 'POST' }]);
  });

  it('reorders only active pages in the requested space, by page ID', async () => {
    grantEditor();
    const positions = [
      { id: 'cb47a282-833e-439f-88a3-1a07826d2d17', position: 30 },
      { id: 'cb47a282-833e-439f-88a3-1a07826d2d18', position: -1 },
    ];

    const response = await reorder(
      request('spaces/guide/reorder', { method: 'POST', body: { positions } }),
      context()
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');

    const patches = mocks.transport.mock.calls.filter(
      ([, init]) => init?.method === 'PATCH'
    );
    expect(
      patches.map(([url, init]) => {
        const target = new URL(String(url));
        return {
          path: target.pathname,
          filters: Object.fromEntries(target.searchParams),
          changes: JSON.parse(String(init?.body)),
        };
      })
    ).toEqual(
      positions.map(({ id, position }) => ({
        path: '/rest/v1/wiki_pages',
        filters: {
          id: `eq.${id}`,
          space_id: 'eq.visible',
          archived_at: 'is.null',
        },
        changes: { position },
      }))
    );
  });

  it('archives the active page and its subtree in one space-scoped update', async () => {
    grantEditor();
    const fallback = mocks.transport.getMockImplementation()!;
    mocks.transport.mockImplementation((url, init) => {
      if (init?.method === 'PATCH') {
        return Promise.resolve(
          Response.json([{ id: page.id }, { id: 'child' }])
        );
      }
      return fallback(url, init);
    });

    const response = await archive(
      request('spaces/guide/page/archive?path=overview', { method: 'POST' }),
      context()
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ archived: 2 });

    const patches = mocks.transport.mock.calls.filter(
      ([, init]) => init?.method === 'PATCH'
    );
    expect(patches).toHaveLength(1);
    const [url, init] = patches[0]!;
    const target = new URL(String(url));
    expect(target.pathname).toBe('/rest/v1/wiki_pages');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      select: 'id',
      space_id: 'eq.visible',
      archived_at: 'is.null',
      or: '(path.eq.overview,path.like.overview/%)',
    });
    const changes = JSON.parse(String(init?.body));
    expect(changes).toEqual({
      archived_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      updated_at: changes.archived_at,
      updated_by: 'actor',
    });
  });

  it('denies a space viewer before looking up an archive target', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'viewer' }] });
    const response = await archive(
      request('spaces/guide/page/archive?path=overview', { method: 'POST' }),
      context()
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ message: 'Forbidden' });
    expect(queryFor('wiki_pages')).toBeUndefined();
  });
});
