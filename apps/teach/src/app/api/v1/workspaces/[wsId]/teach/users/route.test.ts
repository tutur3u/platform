import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  link: vi.fn(),
  rpc: vi.fn(),
  select: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: unknown,
        params: Promise<unknown>
      ) => Promise<Response>
    ) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(request, { user: { id: 'viewer' } }, context.params),
}));
vi.mock('@tuturuuu/education-core/teach/api', () => ({
  requireTeachWorkspaceAccess: async () => ({
    normalizedWsId: 'workspace-a',
    sbAdmin: { from: mocks.link, rpc: mocks.rpc },
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));

import { GET } from './route';

const shown = {
  id: 'person-a',
  full_name: 'Synthetic Student',
  display_name: 'Sam',
  email: 'sam@example.invalid',
  avatar_url: 'https://example.invalid/sam.png',
};
const wholePerson: Record<string, unknown> = {
  ...shown,
  phone: '0900000123',
  birthday: '2010-01-01',
  gender: 'OTHER',
  address: 'Synthetic address',
  national_id: 'synthetic-id',
  guardian: 'Synthetic guardian',
  note: 'Synthetic note',
  balance: 0,
  archived: false,
};

/** Returns whole rows unless the route names columns, as the database does. */
function peopleQuery(person: Record<string, unknown>) {
  let columns = Object.keys(person);
  const query = {
    select: (list = '*'): unknown => {
      mocks.select(list);
      columns =
        list.trim() === '*'
          ? Object.keys(person)
          : list.split(',').map((column) => column.trim());
      return query;
    },
    order: (): unknown => query,
    range: async () => ({
      count: 1,
      data: [
        Object.fromEntries(columns.map((column) => [column, person[column]])),
      ],
      error: null,
    }),
  };
  return query;
}

function linkQuery(virtualUserId: string | null) {
  const query = {
    select: (): unknown => query,
    eq: vi.fn((): unknown => query),
    maybeSingle: async () => ({
      data: virtualUserId ? { virtual_user_id: virtualUserId } : null,
    }),
  };
  mocks.link.mockReturnValue(query);
  return query;
}

function allow(...allowed: string[]) {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (permission: string) => allowed.includes(permission),
  });
}

const search = () =>
  GET(new NextRequest('https://example.invalid/users?q=synthetic'), {
    params: Promise.resolve({ wsId: 'workspace-a' }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockImplementation(() => peopleQuery(wholePerson));
  linkQuery(null);
});

it('returns only the fields the member picker shows', async () => {
  allow('view_users_private_info');

  const response = await search();

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ count: 1, data: [shown] });
  expect(mocks.select).toHaveBeenCalledExactlyOnceWith(
    'id, full_name, display_name, email, avatar_url'
  );
  expect(mocks.rpc).toHaveBeenCalledWith(
    'get_workspace_users',
    expect.objectContaining({
      _ws_id: 'workspace-a',
      search_query: 'synthetic',
    }),
    { count: 'exact' }
  );
});

it.each([['no permission'], ['no permissions result']])(
  'leaves the email out with %s and keeps names and picture',
  async (state) => {
    if (state === 'no permission') allow('view_users_public_info');
    else mocks.getPermissions.mockResolvedValue(null);

    const response = await search();

    expect(await response.json()).toEqual({
      count: 1,
      data: [
        {
          id: 'person-a',
          full_name: 'Synthetic Student',
          display_name: 'Sam',
          avatar_url: 'https://example.invalid/sam.png',
        },
      ],
    });
    // The search text still reaches the database unchanged.
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_workspace_users',
      expect.objectContaining({ search_query: 'synthetic' }),
      { count: 'exact' }
    );
  }
);

it('leaves out a name that is an email address', async () => {
  allow();
  mocks.rpc.mockImplementation(() =>
    peopleQuery({
      ...wholePerson,
      full_name: 'sam@example.invalid',
      display_name: 'sam@example.invalid',
    })
  );

  expect(await (await search()).text()).not.toContain('sam@');
});

it('returns the email of the viewer in their own row', async () => {
  allow();
  const link = linkQuery('person-a');

  expect(await (await search()).json()).toEqual({ count: 1, data: [shown] });
  expect(mocks.link).toHaveBeenCalledWith('workspace_user_linked_users');
  expect(link.eq.mock.calls).toEqual([
    ['ws_id', 'workspace-a'],
    ['platform_user_id', 'viewer'],
  ]);
});
