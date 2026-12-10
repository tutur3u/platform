import {
  context,
  page,
  request,
  setWikiFixture,
  wikiFixtureMocks,
  wsId,
} from './_wiki-route-test-fixtures';
import { expect, it } from 'vitest';
import { PUT as setMember } from './spaces/[space]/members/route';
import { PATCH as updateSpace } from './spaces/[space]/route';

const mocks = wikiFixtureMocks();
const member = {
  user_id: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
};

it.each(['viewer', 'editor'])(
  'refuses an admin grant from a space %s before the database write',
  async (role) => {
    setWikiFixture({ roles: [{ space_id: 'visible', role }] });
    const response = await setMember(
      request('spaces/guide/members', { method: 'PUT', body: member }),
      context()
    );
    expect(response.status).toBe(403);
    expect(
      mocks.transport.mock.calls.some(([, init]) => init?.method === 'POST')
    ).toBe(false);
  }
);

it.each(['space admin', 'workspace document manager'])(
  'permits a %s to grant admin using the existing management check',
  async (authority) => {
    if (authority === 'space admin')
      setWikiFixture({ roles: [{ space_id: 'visible', role: 'admin' }] });
    else
      mocks.getPermissions.mockResolvedValue({
        containsPermission: () => true,
      });
    const original = mocks.transport.getMockImplementation();
    mocks.transport.mockImplementation(async (url, init) =>
      String(url).includes('/wiki_space_members') && init?.method === 'POST'
        ? Response.json(member)
        : original!(url, init)
    );
    const response = await setMember(
      request('spaces/guide/members', { method: 'PUT', body: member }),
      context()
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ member });
    const write = mocks.transport.mock.calls.find(
      ([, init]) => init?.method === 'POST'
    );
    expect(JSON.parse(String(write?.[1]?.body))).toMatchObject({
      ...member,
      space_id: 'visible',
    });
  }
);

it('guards first-time share issuance in the same write as visibility and token rotation', async () => {
  const id = '4f9e8d7c-6811-4231-a7cd-22faefa18756';
  setWikiFixture({
    spaces: [
      {
        id,
        slug: 'guide',
        title: 'Guarded sharing',
        visibility: 'public',
        ws_id: wsId,
        icon: null,
        description: '',
        share_token: 'existing',
        archived_at: null,
        updated_at: page.updated_at,
      },
    ],
  });
  mocks.getPermissions.mockResolvedValue({ containsPermission: () => true });
  const original = mocks.transport.getMockImplementation();
  const writes: URLSearchParams[] = [];
  mocks.transport.mockImplementation(async (url, init) => {
    const { searchParams } = new URL(String(url));
    if (searchParams.get('share_token') === 'not.is.null') {
      expect(searchParams.get('select')).toBe('id');
      expect(searchParams.get('id')).toBe(`eq.${id}`);
      expect(searchParams.get('visibility')).toBe('eq.public');
      expect(searchParams.get('archived_at')).toBe('is.null');
      return Response.json([{ id }]);
    }
    if (init?.method !== 'PATCH') return original!(url, init);
    writes.push(searchParams);
    expect(searchParams.get('visibility')).toBe('eq.public');
    expect(searchParams.get('archived_at')).toBe('is.null');
    return Response.json(null);
  });
  const response = await updateSpace(
    request('spaces/guide', {
      method: 'PATCH',
      body: { share_link: true, share_link_if_missing: true },
    }),
    context()
  );
  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toEqual({
    message: 'Wiki share link already exists',
  });
  expect(writes).toHaveLength(1);
  expect(writes[0]?.get('share_token')).toBe('is.null');
});
