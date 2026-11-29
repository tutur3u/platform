import { expect, it } from 'vitest';
import {
  context,
  created,
  page,
  request,
  setWikiFixture,
  wikiFixtureMocks,
  wsId,
} from './_wiki-route-test-fixtures';
import { GET as search } from './search/route';
import { POST as createSpace } from './spaces/route';

const mocks = wikiFixtureMocks();

it('merges search pages from multiple readable-space batches before limiting results', async () => {
  const spaces = Array.from({ length: 101 }, (_, index) => ({
    id: `space-${index}`,
    ws_id: wsId,
    slug: `guide-${String(index).padStart(3, '0')}`,
    title: 'Handbook',
    visibility: 'workspace',
    icon: null,
    description: '',
    share_token: null,
    archived_at: null,
    updated_at: created,
  }));
  const first = spaces[0]!;
  const last = spaces[100]!;
  const restricted = {
    ...first,
    id: 'restricted',
    slug: 'restricted',
    visibility: 'restricted',
  };
  const otherWorkspace = {
    ...last,
    id: 'other',
    ws_id: '3dc7a24a-f7cd-42f7-a2a8-ba5de00aa325',
  };
  setWikiFixture({
    spaces: [restricted, ...spaces, otherWorkspace],
    pages: [
      { ...page, id: 'first-match', space_id: first.id },
      {
        ...page,
        id: 'newer-match',
        space_id: last.id,
        updated_at: '2026-11-29T00:01:00Z',
      },
      { ...page, id: 'restricted-match', space_id: restricted.id },
      { ...page, id: 'other-match', space_id: otherWorkspace.id },
    ],
  });

  const response = await search(
    request('search?q=kich+ban&limit=1'),
    context()
  );

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    hits: [{ space_slug: last.slug, path: page.path }],
  });
  const batches = mocks.transport.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter(({ pathname }) => pathname.endsWith('/wiki_pages'))
    .map(({ searchParams }) => searchParams.get('space_id'));
  expect(batches).toEqual([
    `in.(${spaces
      .slice(0, 100)
      .map(({ id }) => id)
      .join(',')})`,
    `in.(${last.id})`,
  ]);
});

it('reports a workspace space-slug collision without returning database details', async () => {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (name: string) => name === 'manage_documents',
  });
  mocks.transport.mockResolvedValue(
    Response.json(
      {
        code: '23505',
        message: 'Duplicate row',
        details: 'Fixture constraint details',
      },
      { status: 409 }
    )
  );
  const response = await createSpace(
    request('spaces', {
      method: 'POST',
      body: { slug: 'guide', title: 'Handbook' },
    }),
    context()
  );

  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toEqual({
    message: 'Wiki space slug is taken',
  });
  expect(mocks.transport).toHaveBeenCalledTimes(1);
  const [url, init] = mocks.transport.mock.calls[0]!;
  expect(new URL(String(url)).pathname).toBe('/rest/v1/wiki_spaces');
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body))).toMatchObject({
    ws_id: wsId,
    slug: 'guide',
  });
});
