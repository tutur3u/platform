import {
  MAX_WIKI_MARKDOWN_BYTES,
  MAX_WIKI_PAGE_PUT_BYTES,
} from '@tuturuuu/wiki-core/source/schemas';
import { describe, expect, it } from 'vitest';
import {
  context,
  defaultPut,
  page,
  queryFor,
  request,
  rpcRequests,
  setWikiFixture,
  wikiFixtureMocks,
  wsId,
} from './_wiki-route-test-fixtures';
import { GET as search } from './search/route';
import { GET as exportPages } from './spaces/[space]/export/route';
import { POST as importPages } from './spaces/[space]/import/route';
import { GET as getRevision } from './spaces/[space]/page/revisions/[revision]/route';
import { GET as getPage } from './spaces/[space]/page/route';
import { PUT as put } from './spaces/[space]/pages/route';
import { POST as reorder } from './spaces/[space]/reorder/route';

const mocks = wikiFixtureMocks();

describe('Wiki request boundaries', () => {
  it('requires authentication before serving raw Markdown', async () => {
    const response = await getPage(
      request('spaces/guide/page?path=overview&format=md', { auth: false }),
      context()
    );
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ message: 'Unauthorized' });
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it('returns the same response for hidden and missing space exports', async () => {
    mocks.getMembership.mockResolvedValue({ ok: false });
    const hidden = await exportPages(request('spaces/guide/export'), context());
    const absent = await exportPages(
      request('spaces/absent/export'),
      context('absent')
    );
    expect(hidden.status).toBe(404);
    expect(absent.status).toBe(404);
    await expect(hidden.json()).resolves.toEqual(await absent.json());
    expect(hidden.headers.get('cache-control')).toBe('private, no-store');
    expect(queryFor('wiki_pages')).toBeUndefined();
  });

  it('rejects a noncanonical space slug before querying spaces', async () => {
    const response = await getPage(
      request('spaces/Guide/page?path=overview'),
      context('Guide')
    );
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      message: 'Wiki space not found',
    });
    expect(queryFor('wiki_spaces')).toBeUndefined();
  });

  it.each(['guide/../overview', 'guide//overview', '/overview', 'Overview'])(
    'rejects page path %s before looking it up',
    async (path) => {
      const query = new URLSearchParams({ path });
      const response = await getPage(
        request(`spaces/guide/page?${query}`),
        context()
      );
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        message:
          'Expected a canonical wiki path (kebab-case segments, up to eight)',
      });
      expect(queryFor('wiki_pages')).toBeUndefined();
      expect(queryFor('wiki_page_redirects')).toBeUndefined();
    }
  );

  it.each(['abc', '0', '-1', '1.5', '2147483648'])(
    'rejects malformed revision id %s without querying history',
    async (revision) => {
      const response = await getRevision(
        request(`spaces/guide/page/revisions/${revision}?path=overview`),
        { params: Promise.resolve({ space: 'guide', wsId, revision }) }
      );
      expect(response.status).toBe(400);
      expect(queryFor('wiki_page_revisions')).toBeUndefined();
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
  );

  it('rejects a reorder with an invalid page ID before any updates', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const response = await reorder(
      request('spaces/guide/reorder', {
        method: 'POST',
        body: { positions: [{ id: 'not-a-uuid', position: 0 }] },
      }),
      context()
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      message: expect.stringMatching(/^positions\.0\.id:/),
    });
    expect(queryFor('wiki_pages')).toBeUndefined();
  });

  it('counts UTF-8 Markdown bytes independently of the JSON request limit', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const response = await put(
      request('spaces/guide/pages', {
        method: 'PUT',
        body: {
          ...defaultPut,
          body: 'é'.repeat(MAX_WIKI_MARKDOWN_BYTES / 2 + 1),
        },
      }),
      context()
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'body: Page body exceeds 1 MB',
    });
    expect(rpcRequests()).toHaveLength(0);
  });

  it('limits a page PUT request even without a Content-Length header', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const req = request('spaces/guide/pages', {
      method: 'PUT',
      body: { ...defaultPut, body: 'a'.repeat(MAX_WIKI_PAGE_PUT_BYTES) },
    });
    expect(req.headers.get('content-length')).toBeNull();
    const response = await put(req, context());
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({
      message: 'Wiki request body is too large',
    });
    expect(rpcRequests()).toHaveLength(0);
  });

  it('rejects an import with 201 small pages before reading or writing the tree', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const response = await importPages(
      request('spaces/guide/import', {
        method: 'POST',
        body: {
          dry_run: false,
          pages: Array.from({ length: 201 }, (_, i) => ({
            path: `page-${i}`,
            title: `Page ${i}`,
            body: '',
          })),
        },
      }),
      context()
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      message: expect.stringMatching(/^pages:/),
    });
    expect(queryFor('wiki_pages')).toBeUndefined();
    expect(rpcRequests()).toHaveLength(0);
  });
});

describe('Wiki search query handling', () => {
  it('keeps quotes, plus and ampersand inside one text-search parameter', async () => {
    const query = new URLSearchParams({
      q: '"Kịch bản" & Café+trà',
      limit: '7',
    });
    const response = await search(request(`search?${query}`), context());
    expect(response.status).toBe(200);
    const filters = queryFor('wiki_pages');
    expect(filters?.getAll('fts')).toEqual([
      'wfts(simple)."kich ban" & cafe+tra',
    ]);
    expect(filters?.get('space_id')).toBe('in.(visible)');
    expect(filters?.get('limit')).toBe('7');
    await expect(response.json()).resolves.toMatchObject({
      hits: [{ path: page.path, space_slug: 'guide' }],
    });
  });

  it('skips page search for punctuation without searchable words', async () => {
    const query = new URLSearchParams({ q: '!? + —' });
    const response = await search(request(`search?${query}`), context());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ hits: [] });
    expect(queryFor('wiki_pages')).toBeUndefined();
  });
});
