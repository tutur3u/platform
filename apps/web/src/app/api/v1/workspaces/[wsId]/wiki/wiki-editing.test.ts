import {
  context,
  page,
  request,
  rpcRequests,
  setWikiFixture,
  wikiFixtureMocks,
} from './_wiki-route-test-fixtures';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as previewArchive } from './spaces/[space]/pages/route';
import { POST as movePage } from './spaces/[space]/page/move/route';
import { POST as restorePage } from './spaces/[space]/page/restore/route';

const mocks = wikiFixtureMocks();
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

it('restricts a paginated archive preview to the live subtree and performs no writes', async () => {
  const original = mocks.transport.getMockImplementation();
  const children = Array.from({ length: 251 }, (_, index) => ({
    path: `overview/page-${String(index).padStart(3, '0')}`,
  }));
  mocks.transport.mockImplementation(async (url, init) => {
    const { searchParams } = new URL(String(url));
    if (searchParams.get('select') !== 'path') return original!(url, init);
    expect(searchParams.get('space_id')).toBe('eq.visible');
    expect(searchParams.get('archived_at')).toBe('is.null');
    expect(searchParams.get('or')).toBe(
      '(path.eq.overview,path.like.overview/%)'
    );
    expect(searchParams.get('limit')).toBe('251');
    const cursor = searchParams.get('path');
    return Response.json(
      cursor
        ? children.slice(249)
        : [{ path: 'overview' }, ...children.slice(0, 250)]
    );
  });
  const endpoint = 'spaces/guide/pages?archive_path=overview';
  const first = await previewArchive(request(endpoint), context());
  expect(first.status).toBe(200);
  const firstPage = await first.json();
  expect(firstPage.paths).toHaveLength(250);
  expect(firstPage.next_cursor).toBe('overview/page-248');
  const second = await previewArchive(
    request(`${endpoint}&cursor=${firstPage.next_cursor}`),
    context()
  );
  await expect(second.json()).resolves.toEqual({
    paths: ['overview/page-249', 'overview/page-250'],
    next_cursor: null,
  });
  expect(
    mocks.transport.mock.calls.some(
      ([, init]) => init?.method && init.method !== 'GET'
    )
  ).toBe(false);
});

it('requires edit access for archive previews and preserves the regular page list', async () => {
  setWikiFixture({ roles: [{ space_id: 'visible', role: 'viewer' }] });
  const denied = await previewArchive(
    request('spaces/guide/pages?archive_path=overview'),
    context()
  );
  expect(denied.status).toBe(403);
  const pageList = await previewArchive(
    request('spaces/guide/pages'),
    context()
  );
  expect(pageList.status).toBe(200);
  await expect(pageList.json()).resolves.toMatchObject({
    pages: [{ path: 'overview' }],
  });
});

it.each([
  'observed archived',
  'missing at read',
  'stale at read',
  'changed before save',
  'still live',
])(
  'checks the restore target and uses the service RPC when %s',
  async (state) => {
    const expectedId = 'd9dabae2-d044-4632-90bf-5886a452cdfe';
    setWikiFixture({ pages: [{ ...page, id: expectedId }] });
    const original = mocks.transport.getMockImplementation();
    let afterRevisionLookup = false;
    let observedTarget = false;
    mocks.transport.mockImplementation(async (url, init) => {
      const { pathname, searchParams } = new URL(String(url));
      if (pathname.endsWith('/wiki_page_revisions')) afterRevisionLookup = true;
      if (afterRevisionLookup && pathname.endsWith('/wiki_pages')) {
        observedTarget = true;
        expect(searchParams.get('id')).toBe(`eq.${expectedId}`);
        expect(searchParams.get('space_id')).toBe(`eq.${page.space_id}`);
        expect(searchParams.get('path')).toBe(`eq.${page.path}`);
        if (state === 'missing at read') return Response.json([]);
        return Response.json([
          {
            ...page,
            revision: state === 'stale at read' ? 3 : 2,
            archived_at: state === 'observed archived' ? page.updated_at : null,
          },
        ]);
      }
      if (pathname.endsWith('/rpc/wiki_put_page')) {
        expect(observedTarget).toBe(true);
        expect(JSON.parse(String(init?.body))).toMatchObject({
          p_space_id: page.space_id,
          p_path: page.path,
          p_base_revision: 2,
          p_message: 'Restored revision 1',
        });
        return Response.json([
          {
            status: state === 'changed before save' ? 'conflict' : 'updated',
            revision: 3,
            page_id: page.id,
          },
        ]);
      }
      return original!(url, init);
    });
    const response = await restorePage(
      request('spaces/guide/page/restore?path=overview', {
        method: 'POST',
        body: {
          revision: 1,
          base_revision: 2,
          require_live: true,
          expected_page_id: expectedId,
        },
      }),
      context()
    );
    expect(response.status).toBe(state === 'still live' ? 200 : 409);
    if (state !== 'still live') {
      await expect(response.json()).resolves.toMatchObject({
        status: 'conflict',
        reason:
          state === 'observed archived'
            ? 'archived'
            : state === 'missing at read'
              ? 'page_mismatch'
              : 'revision_mismatch',
      });
    }
    expect(rpcRequests()).toHaveLength(
      state === 'still live' || state === 'changed before save' ? 1 : 0
    );
  }
);

it.each([
  { action: 'move', route: movePage, mutation: { to_path: 'new-page' } },
  {
    action: 'restore',
    route: restorePage,
    mutation: { revision: 1, require_live: true },
  },
])(
  'refuses $action when the path resolves to a different page with the same revision',
  async ({ action, route, mutation }) => {
    const response = await route(
      request(`spaces/guide/page/${action}?path=overview`, {
        method: 'POST',
        body: {
          ...mutation,
          base_revision: page.revision,
          expected_page_id: 'd9dabae2-d044-4632-90bf-5886a452cdfe',
        },
      }),
      context()
    );
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      status: 'conflict',
      reason: 'page_mismatch',
    });
    expect(rpcRequests()).toHaveLength(0);
  }
);

it('reports the move RPC refusal and sends the expected identity to the RPC', async () => {
  const expectedId = 'd9dabae2-d044-4632-90bf-5886a452cdfe';
  setWikiFixture({ pages: [{ ...page, id: expectedId }] });
  const original = mocks.transport.getMockImplementation();
  mocks.transport.mockImplementation(async (url, init) => {
    if (String(url).includes('/rpc/wiki_move_page')) {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        p_page_id: expectedId,
        p_base_revision: page.revision,
      });
      return Response.json([{ status: 'path_taken', path: page.path }]);
    }
    return original!(url, init);
  });
  const response = await movePage(
    request('spaces/guide/page/move?path=overview', {
      method: 'POST',
      body: {
        to_path: 'taken',
        expected_page_id: expectedId,
        base_revision: page.revision,
      },
    }),
    context()
  );
  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toMatchObject({
    status: 'path_taken',
    reason: 'path_taken',
    message: 'Wiki move refused (path_taken)',
  });
  expect(rpcRequests()).toHaveLength(1);
});
