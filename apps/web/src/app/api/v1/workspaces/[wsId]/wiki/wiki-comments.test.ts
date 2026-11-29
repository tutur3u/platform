import { beforeEach, describe, expect, it } from 'vitest';
import {
  created,
  page,
  request,
  setWikiFixture,
  wikiFixtureMocks,
  wsId,
} from './_wiki-route-test-fixtures';
import {
  DELETE as remove,
  PATCH as patch,
} from './spaces/[space]/page/comments/[comment]/route';

const mocks = wikiFixtureMocks();
const own = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const foreign = '33333333-3333-4333-8333-333333333333';
let rows: {
  id: string;
  page_id: string;
  author_id: string | null;
  body_md: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}[];
let writes: { method: string; body: unknown; query: URLSearchParams }[];

const ctx = (comment: string) => ({
  params: Promise.resolve({ wsId, space: 'guide', comment }),
});
const path = (comment: string) =>
  `spaces/guide/page/comments/${comment}?path=overview`;
const resolve = (comment: string, resolved = true) =>
  patch(
    request(path(comment), { method: 'PATCH', body: { resolved } }),
    ctx(comment)
  );
const del = (comment: string) =>
  remove(request(path(comment), { method: 'DELETE' }), ctx(comment));
const eq = (query: URLSearchParams, key: string) =>
  query.get(key)?.replace(/^eq\./, '');

beforeEach(() => {
  const row = (id: string, author_id: string, page_id = page.id) => ({
    id,
    page_id,
    author_id,
    body_md: 'A note',
    created_at: created,
    updated_at: created,
    resolved_at: null,
  });
  rows = [row(own, 'actor'), row(other, 'member'), row(foreign, 'actor', 'p2')];
  writes = [];
  const fallback = mocks.transport.getMockImplementation();
  mocks.transport.mockImplementation(async (raw, init) => {
    const url = new URL(String(raw));
    if (!url.pathname.endsWith('/wiki_page_comments'))
      return fallback!(raw, init);
    const q = url.searchParams;
    const match = rows.filter(
      (item) => item.id === eq(q, 'id') && item.page_id === eq(q, 'page_id')
    );
    const method = init?.method ?? 'GET';
    if (method === 'GET') return Response.json(match);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    writes.push({ method, body, query: q });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({ ...match[0], ...body });
  });
});

describe('Wiki comment moderation', () => {
  it('lets authors resolve, reopen and delete their own comments', async () => {
    const resolved = await resolve(own);
    expect(resolved.status).toBe(200);
    const { comment } = await resolved.json();
    expect(comment).toMatchObject({
      id: own,
      author: { is_self: true },
    });
    expect(comment.resolved_at).toEqual(expect.any(String));
    expect(comment).not.toHaveProperty('author_id');
    expect((await resolve(own, false)).status).toBe(200);
    expect(writes.at(-1)?.body).toEqual({ resolved_at: null });
    const deleted = await del(own);
    expect(deleted.status).toBe(204);
    expect(deleted.headers.get('cache-control')).toBe('private, no-store');
    expect(writes.map((write) => write.method)).toEqual([
      'PATCH',
      'PATCH',
      'DELETE',
    ]);
    for (const write of writes) {
      expect(eq(write.query, 'id')).toBe(own);
      expect(eq(write.query, 'page_id')).toBe(page.id);
    }
  });

  it("refuses a reader-only member on someone else's comment", async () => {
    expect((await resolve(other)).status).toBe(403);
    expect((await del(other)).status).toBe(403);
    expect(writes).toEqual([]);
  });

  it('lets editors resolve and managers delete any comment', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    expect((await resolve(other)).status).toBe(200);
    expect((await del(other)).status).toBe(403);
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'admin' }] });
    expect((await del(other)).status).toBe(204);
    expect(writes.map((write) => write.method)).toEqual(['PATCH', 'DELETE']);
  });

  it('returns 404 for comments on another page and malformed ids', async () => {
    for (const id of [foreign, 'not-a-uuid']) {
      expect((await resolve(id)).status).toBe(404);
      expect((await del(id)).status).toBe(404);
    }
    expect(writes).toEqual([]);
  });

  it('rejects non-members and invalid bodies before writing', async () => {
    const invalid = await patch(
      request(path(own), { method: 'PATCH', body: { resolved: 'yes' } }),
      ctx(own)
    );
    expect(invalid.status).toBe(400);
    setWikiFixture({
      spaces: [
        {
          id: 'visible',
          slug: 'guide',
          title: 'A guide',
          visibility: 'authenticated',
          ws_id: wsId,
          icon: null,
          description: '',
          share_token: null,
          archived_at: null,
          updated_at: created,
        },
      ],
    });
    mocks.getMembership.mockResolvedValue({ ok: false });
    expect((await resolve(own)).status).toBe(403);
    expect((await del(own)).status).toBe(403);
    expect(writes).toEqual([]);
  });
});
