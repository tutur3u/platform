import { describe, expect, it } from 'vitest';
import {
  context,
  created,
  defaultPut,
  wikiFixtureMocks,
  page,
  queryFor,
  request,
  rootId,
  rpcRequests,
  setWikiFixture,
  wsId,
} from './_wiki-route-test-fixtures';
import { GET as search } from './search/route';
import { POST as importPages } from './spaces/[space]/import/route';
import { POST as move } from './spaces/[space]/page/move/route';
import { GET as revisions } from './spaces/[space]/page/revisions/route';
import { GET as getRevision } from './spaces/[space]/page/revisions/[revision]/route';
import { GET as getPage } from './spaces/[space]/page/route';
import { GET as getPages, PUT as put } from './spaces/[space]/pages/route';
import { GET as getSpace } from './spaces/[space]/route';
import { POST as createSpace } from './spaces/route';

const mocks = wikiFixtureMocks();

describe('Wiki API authorization', () => {
  it('returns 401 before querying the Wiki store when unauthenticated', async () => {
    const res = await getSpace(
      request('spaces/guide', { auth: false }),
      context()
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it('returns the same 404 for missing and unreadable spaces with no page titles', async () => {
    mocks.getMembership.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });
    const [hidden, missing] = await Promise.all([
      getSpace(request('spaces/guide'), context()),
      getSpace(request('spaces/absent'), context('absent')),
    ]);
    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await hidden.json()).toEqual(await missing.json());
    expect(queryFor('wiki_pages')).toBeUndefined();
  });

  it('allows an invited viewer to read a restricted space', async () => {
    const denied = await getPages(
      request('spaces/secret/pages'),
      context('secret')
    );
    expect(denied.status).toBe(404);
    setWikiFixture({ roles: [{ space_id: 'secret', role: 'viewer' }] });
    const allowed = await getPages(
      request('spaces/secret/pages'),
      context('secret')
    );
    expect(allowed.status).toBe(200);
    await expect(allowed.json()).resolves.toMatchObject({
      pages: [{ title: 'Hidden title' }],
    });
  });

  it('requires the flag for writes and exempts root reads only', async () => {
    mocks.featureFlag.mockResolvedValue(false);
    const read = await getSpace(
      request('spaces/guide', { workspace: rootId }),
      context('guide', rootId)
    );
    expect(read.status).toBe(404);
    const head = await getSpace(
      request('spaces/guide', { workspace: rootId, method: 'HEAD' }),
      context('guide', rootId)
    );
    expect(head.status).toBe(404);
    expect(mocks.featureFlag).not.toHaveBeenCalled();
    for (const res of [
      await getSpace(request('spaces/guide'), context()),
      await createSpace(
        request('spaces', { method: 'POST', workspace: rootId, body: {} }),
        context('guide', rootId)
      ),
    ]) {
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toEqual({
        message: 'Wiki is disabled',
      });
    }
  });
});

describe('Wiki pages and discovery', () => {
  it('accepts editor puts, preserving idempotent and stale revision statuses', async () => {
    setWikiFixture({ rpcStatus: ['created', 'unchanged', 'conflict'] });
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const makePut = (body: object) =>
      put(request('spaces/guide/pages', { method: 'PUT', body }), context());
    for (const [code, status, payload] of [
      [201, 'created', defaultPut],
      [200, 'unchanged', defaultPut],
      [409, 'conflict', { ...defaultPut, base_revision: 1 }],
    ] as const) {
      const res = await makePut(payload);
      expect(res.status).toBe(code);
      await expect(res.json()).resolves.toMatchObject({
        status,
        path: 'overview',
      });
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    expect(mocks.createClient).toHaveBeenCalledWith(expect.any(Request));
    expect(rpcRequests()).toHaveLength(3);
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'viewer' }] });
    expect((await makePut(defaultPut)).status).toBe(403);
    expect(rpcRequests()).toHaveLength(3);
  });

  it('does not revive archived ancestors while creating missing parents', async () => {
    setWikiFixture({
      pages: [{ ...page, path: 'archived', archived_at: created }],
    });
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    setWikiFixture({ rpcStatus: ['parent_missing'] });
    const body = {
      ...defaultPut,
      path: 'archived/child',
      create_parents: true,
    };
    const res = await put(
      request('spaces/guide/pages', { method: 'PUT', body }),
      context()
    );
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({
      status: 'parent_missing',
    });
    expect(rpcRequests()).toHaveLength(1);
  });

  it('only issues create-only writes for missing ancestors', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    setWikiFixture({ rpcStatus: ['parent_missing', 'unchanged', 'created'] });
    const body = { ...defaultPut, path: 'new/child', create_parents: true };
    const res = await put(
      request('spaces/guide/pages', { method: 'PUT', body }),
      context()
    );
    expect(res.status).toBe(201);
    const args = rpcRequests().map(([, init]) =>
      JSON.parse(String(init?.body))
    );
    expect(args).toMatchObject([
      { p_path: 'new/child' },
      { p_path: 'new', p_create_only: true, p_body_md: '' },
      { p_path: 'new/child' },
    ]);
    expect(args[0]).not.toHaveProperty('p_create_only');
    expect(args[2]).not.toHaveProperty('p_create_only');
  });

  it('plans dry-run imports parents first without issuing a write', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const res = await importPages(
      request('spaces/guide/import', {
        method: 'POST',
        body: {
          pages: [
            { path: 'new/child', title: 'Child', body: '' },
            defaultPut,
            { path: 'new', title: 'Parent', body: '' },
            { path: 'missing/child', title: 'Orphan', body: '' },
          ],
        },
      }),
      context()
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      dry_run: true,
      pages: [
        { path: 'overview', status: 'unchanged' },
        { path: 'new', status: 'created' },
        { path: 'new/child', status: 'created' },
        { path: 'missing/child', status: 'parent_missing' },
      ],
    });
    expect(
      mocks.transport.mock.calls.every(([, init]) => init?.method === 'GET')
    ).toBe(true);
  });

  it('applies import pages parents first even when the payload is unordered', async () => {
    setWikiFixture({
      roles: [{ space_id: 'visible', role: 'editor' }],
      rpcStatus: ['created', 'created'],
    });
    const res = await importPages(
      request('spaces/guide/import', {
        method: 'POST',
        body: {
          dry_run: false,
          pages: [
            { path: 'new/child', title: 'Child', body: '' },
            { path: 'new', title: 'Parent', body: '' },
          ],
        },
      }),
      context()
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      dry_run: false,
      pages: [
        { path: 'new', status: 'created' },
        { path: 'new/child', status: 'created' },
      ],
    });
    const args = rpcRequests().map(([, init]) =>
      JSON.parse(String(init?.body))
    );
    expect(args.map((arg) => arg.p_path)).toEqual(['new', 'new/child']);
  });

  it('searches folded Vietnamese text in readable spaces only', async () => {
    const res = await search(request('search?q=kich+ban'), context());
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.hits).toEqual([
      expect.objectContaining({
        space_slug: 'guide',
        path: 'overview',
        snippet: expect.stringContaining('Kịch bản'),
      }),
    ]);
    const filters = queryFor('wiki_pages');
    expect(filters?.get('space_id')).toBe('in.(visible)');
    expect(filters?.get('fts')).toBe('wfts(simple).kich ban');
    expect(filters?.get('archived_at')).toBe('is.null');
    expect(
      (await search(request('search?q=kich+ban&space=secret'), context()))
        .status
    ).toBe(404);
  });

  it('scopes backlink filtering by workspace and readable spaces before the limit', async () => {
    const res = await getPage(
      request('spaces/guide/page?path=overview'),
      context()
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      backlinks: [{ space_slug: 'guide', path: 'related', title: 'Related' }],
    });
    const filters = queryFor('wiki_page_links');
    expect(filters?.get('wiki_pages.wiki_spaces.ws_id')).toBe(`eq.${wsId}`);
    expect(filters?.get('wiki_pages.space_id')).toBe('in.(visible)');
    expect(filters?.get('limit')).toBe('200');
  });

  it('scopes revision reads and move RPC args to the space resolved from the route', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const list = await revisions(
      request('spaces/guide/page/revisions?path=overview'),
      context()
    );
    expect(list.status).toBe(200);
    expect(queryFor('wiki_page_revisions')?.get('wiki_pages.space_id')).toBe(
      'eq.visible'
    );
    mocks.transport.mockClear();
    const detail = await getRevision(
      request('spaces/guide/page/revisions/1?path=overview'),
      context()
    );
    expect(detail.status).toBe(200);
    expect(queryFor('wiki_page_revisions')?.get('wiki_pages.space_id')).toBe(
      'eq.visible'
    );
    const moved = await move(
      request('spaces/guide/page/move?path=overview', {
        method: 'POST',
        body: { to_path: 'renamed', base_revision: 2 },
      }),
      context()
    );
    expect(moved.status).toBe(200);
    expect(JSON.parse(String(rpcRequests()[0]?.[1]?.body))).toMatchObject({
      p_space_id: 'visible',
      p_page_id: page.id,
      p_to_path: 'renamed',
      p_base_revision: 2,
    });
  });
});
