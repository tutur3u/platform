import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), select: vi.fn() }));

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
      handler(request, {}, context.params),
}));
vi.mock('@tuturuuu/education-core/teach/api', () => ({
  requireTeachWorkspaceAccess: async () => ({
    normalizedWsId: 'workspace-a',
    sbAdmin: { rpc: mocks.rpc },
  }),
}));

import { GET } from './route';

const shown = {
  id: 'person-a',
  full_name: 'Synthetic Student',
  display_name: 'Sam',
  email: 'sam@example.invalid',
  avatar_url: 'https://example.invalid/sam.png',
};
const person: Record<string, unknown> = {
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
function peopleQuery() {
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

it('returns only the fields the member picker shows', async () => {
  mocks.rpc.mockImplementation(peopleQuery);

  const response = await GET(
    new NextRequest('https://example.invalid/users?q=synthetic'),
    { params: Promise.resolve({ wsId: 'workspace-a' }) }
  );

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
