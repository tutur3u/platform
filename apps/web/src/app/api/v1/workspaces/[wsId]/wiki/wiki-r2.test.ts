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
import {
  MAX_WIKI_IMPORT_BYTES,
  MAX_WIKI_MARKDOWN_BYTES,
} from '@tuturuuu/wiki-core/source/schemas';
import { describe, expect, it } from 'vitest';
import { parseWikiMarkdownFile } from '@tuturuuu/wiki-core/source';
import { createWikiShareToken } from '@/lib/wiki/share-token';
import { GET as search } from './search/route';
import { GET as exportPages } from './spaces/[space]/export/route';
import { POST as importPages } from './spaces/[space]/import/route';
import {
  GET as listComments,
  POST as postComment,
} from './spaces/[space]/page/comments/route';
import {
  DELETE as unstar,
  POST as star,
} from './spaces/[space]/page/star/route';
import { GET as getSpace } from './spaces/[space]/route';
import { GET as getShareLink } from './spaces/[space]/share-link/route';
import { GET as listSpaces, POST as createSpace } from './spaces/route';

const mocks = wikiFixtureMocks();
const shareToken = 's'.repeat(43);
function setSpace(visibility: string, token = shareToken, id = 'visible') {
  setWikiFixture({
    spaces: [
      {
        id,
        slug: 'guide',
        title: 'A guide',
        visibility,
        ws_id: wsId,
        icon: null,
        description: '',
        share_token: token,
        archived_at: null,
        updated_at: page.updated_at,
      },
    ],
  });
}

describe('Wiki sharing and member activity', () => {
  it.each(['authenticated', 'public'])(
    'gates comment and star activity for non-member %s readers',
    async (visibility) => {
      setSpace(visibility);
      mocks.getMembership.mockResolvedValue({ ok: false });
      expect(
        (await getSpace(request('spaces/guide', { shareToken }), context()))
          .status
      ).toBe(200);
      const comments = 'spaces/guide/page/comments?path=overview';
      const stars = 'spaces/guide/page/star?path=overview';
      for (const response of [
        await listComments(request(comments, { shareToken }), context()),
        await postComment(
          request(comments, {
            shareToken,
            method: 'POST',
            body: { body: 'A note' },
          }),
          context()
        ),
        await star(request(stars, { shareToken, method: 'POST' }), context()),
        await unstar(
          request(stars, { shareToken, method: 'DELETE' }),
          context()
        ),
      ]) {
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ message: 'Forbidden' });
      }
      expect(queryFor('wiki_page_comments')).toBeUndefined();
      expect(queryFor('wiki_page_stars')).toBeUndefined();
    }
  );

  it.each([true, false])(
    'allows member activity and limits the comment list (workspace member=%s)',
    async (workspaceMember) => {
      setSpace(workspaceMember ? 'workspace' : 'restricted');
      if (!workspaceMember)
        setWikiFixture({ roles: [{ space_id: 'visible', role: 'viewer' }] });
      mocks.getMembership.mockResolvedValue({ ok: workspaceMember });

      const comments = 'spaces/guide/page/comments?path=overview';
      const stars = 'spaces/guide/page/star?path=overview';
      const list = await listComments(request(comments), context());
      expect(list.status).toBe(200);
      const { comments: listed } = await list.json();
      expect(listed).toHaveLength(200);
      expect(listed[0]).not.toHaveProperty('author_id');
      expect(listed[0].author).toEqual({ name: 'Name member', is_self: false });
      expect(queryFor('wiki_page_comments')?.get('limit')).toBe('200');
      expect(
        (
          await postComment(
            request(comments, { method: 'POST', body: { body: 'A note' } }),
            context()
          )
        ).status
      ).toBe(201);
      expect(
        (await star(request(stars, { method: 'POST' }), context())).status
      ).toBe(200);
      expect(
        (await unstar(request(stars, { method: 'DELETE' }), context())).status
      ).toBe(200);
    }
  );

  it('keeps the share link endpoint manager-only, even with a valid share token', async () => {
    const id = '4f9e8d7c-6811-4231-a7cd-22faefa18756';
    const token = createWikiShareToken(id);
    setSpace('public', token, id);
    const read = request('spaces/guide/share-link', { shareToken: token });
    const denied = await getShareLink(read, context());
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ message: 'Forbidden' });
    mocks.getPermissions.mockResolvedValue({ containsPermission: () => true });
    const allowed = await getShareLink(read, context());
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('cache-control')).toBe('private, no-store');
    expect(await allowed.json()).toEqual({
      has_share_link: true,
      share_token: token,
    });

    setSpace('public');
    const legacy = await getShareLink(read, context());
    expect(await legacy.json()).toEqual({
      has_share_link: true,
      share_token: null,
    });
  });

  it('accepts the share header and disregards URL tokens for reads and search', async () => {
    setSpace('public');
    mocks.getMembership.mockResolvedValue({ ok: false });
    expect(
      (await getSpace(request(`spaces/guide?token=${shareToken}`), context()))
        .status
    ).toBe(404);
    expect(
      (
        await search(
          request(`search?q=kich&space=guide&token=${shareToken}`),
          context()
        )
      ).status
    ).toBe(404);
    expect(
      (await getSpace(request('spaces/guide', { shareToken }), context()))
        .status
    ).toBe(200);
    expect(
      (
        await search(
          request('search?q=kich&space=guide', { shareToken }),
          context()
        )
      ).status
    ).toBe(200);
  });

  it('matches enabled but unreadable responses when disabled for a non-member', async () => {
    mocks.getMembership.mockResolvedValue({ ok: false });
    for (const [read, path] of [
      [getSpace, 'spaces/guide'],
      [listSpaces, 'spaces'],
      [search, 'search?q=kich'],
      [search, 'search?q=kich&space=guide'],
      [search, 'search?q=kich&limit=1000'],
    ] as const) {
      mocks.featureFlag.mockResolvedValue(true);
      const enabled = await read(request(path), context());
      mocks.featureFlag.mockResolvedValue(false);
      const disabled = await read(request(path), context());
      expect(disabled.status).toBe(enabled.status);
      expect(await disabled.json()).toEqual(await enabled.json());
      expect(disabled.headers.get('cache-control')).toBe('private, no-store');
    }
  });
  it.each([true, false])(
    'responds identically to non-member space creation (enabled=%s)',
    async (enabled) => {
      mocks.getMembership.mockResolvedValue({ ok: false });
      mocks.featureFlag.mockResolvedValue(enabled);
      const response = await createSpace(
        request('spaces', {
          method: 'POST',
          body: { slug: 'guide', title: 'A guide' },
        }),
        context()
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        message: 'Wiki space not found',
      });
      expect(mocks.transport).not.toHaveBeenCalled();
    }
  );
});

describe('Wiki import and export payload limits', () => {
  it('exports the page identity and revision for a protected round-trip', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    setWikiFixture({ pages: [{ ...page, id, revision: 8 }] });
    const response = await exportPages(
      request('spaces/guide/export'),
      context()
    );
    const { files } = await response.json();

    expect(response.status).toBe(200);
    expect(parseWikiMarkdownFile(files[0].content)).toMatchObject({
      page_id: id,
      revision: 8,
      body: page.body_md,
    });
  });

  it('caps export at 200 pages and resumes strictly after the cursor', async () => {
    setWikiFixture({
      pages: Array.from({ length: 201 }, (_, index) => ({
        ...page,
        path: `page-${String(index).padStart(3, '0')}`,
        body_md: '',
      })),
    });
    const first = await exportPages(request('spaces/guide/export'), context());
    const payload = await first.json();
    expect(first.status).toBe(200);
    expect(payload.files).toHaveLength(200);
    expect(payload.next_cursor).toBe('page-199');
    const next = await exportPages(
      request(`spaces/guide/export?cursor=${payload.next_cursor}`),
      context()
    );
    await expect(next.json()).resolves.toMatchObject({
      files: [{ name: 'page-200.md' }],
      next_cursor: null,
    });
    expect(
      (
        await exportPages(
          request('spaces/guide/export?cursor=../bad'),
          context()
        )
      ).status
    ).toBe(400);
  });

  it('counts escaped JSON bytes and serves a deferred page on the next request', async () => {
    setWikiFixture({
      pages: Array.from({ length: 4 }, (_, index) => ({
        ...page,
        path: `large-${index}`,
        body_md: '\u0001'.repeat(MAX_WIKI_MARKDOWN_BYTES),
      })),
    });
    const first = await exportPages(request('spaces/guide/export'), context());
    const text = await first.text();
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(
      10 * 1024 * 1024
    );
    const payload = JSON.parse(text);
    expect(payload.files.map((file: { name: string }) => file.name)).toEqual([
      'large-0.md',
    ]);
    expect(payload.next_cursor).toBe('large-0');
    const next = await exportPages(
      request('spaces/guide/export?cursor=large-0'),
      context()
    );
    await expect(next.json()).resolves.toMatchObject({
      files: [{ name: 'large-1.md' }],
    });
  });

  it('rejects oversized actual import bodies without Content-Length', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const pages = Array.from({ length: 9 }, (_, index) => ({
      ...defaultPut,
      path: `large-${index}`,
      body: 'a'.repeat(MAX_WIKI_MARKDOWN_BYTES),
    }));
    const req = request('spaces/guide/import', {
      method: 'POST',
      body: { pages },
    });
    expect(req.headers.get('content-length')).toBeNull();
    const response = await importPages(req, context());
    expect(response.status).toBe(413);
    expect(rpcRequests()).toHaveLength(0);
    const declared = request('spaces/guide/import', {
      method: 'POST',
      body: { pages: [defaultPut] },
    });
    declared.headers.set('content-length', String(MAX_WIKI_IMPORT_BYTES + 1));
    expect((await importPages(declared, context())).status).toBe(413);
  });
});
