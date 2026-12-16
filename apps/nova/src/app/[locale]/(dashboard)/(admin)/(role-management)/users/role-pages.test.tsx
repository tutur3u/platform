import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getUser,
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  getAppSessionUserFromRequest: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('@/components/custom-data-table', () => ({
  CustomDataTable: () => null,
}));
vi.mock('./columns', () => ({ getUserColumns: () => [] }));
vi.mock('./enabled-filter', () => ({ default: () => null }));
vi.mock('./role-filter', () => ({ default: () => null }));
vi.mock('./whitelist/whitelist-client-page', () => ({ default: () => null }));
vi.mock('./whitelist/whitelist-columns', () => ({
  getNovaRoleColumns: () => [],
}));

const { default: UsersPage } = await import('./page');
const { default: WhitelistPage } = await import('./whitelist/page');
const { getNovaUsers } = await import('./data');

type Call = [string, ...unknown[]];
type Result = { data?: unknown; error?: unknown; count?: number };

const MANAGER = { enabled: true, allow_role_management: true };
const USER = {
  id: 'user-1',
  display_name: 'Lan',
  avatar_url: null,
  email: 'lan@example.test',
  created_at: '2026-01-01T00:00:00Z',
  enabled: true,
  allow_challenge_management: false,
  allow_manage_all_challenges: false,
  allow_role_management: false,
};

/** An admin client that records every query and answers by table. */
function adminClient({
  role = MANAGER as object | null,
  tables = {} as Record<string, Result>,
} = {}) {
  const reads: Record<string, Call[][]> = {};
  const from = (table: string) => {
    const calls: Call[] = [];
    const query: unknown = new Proxy(
      {},
      {
        get(_, method: string) {
          if (method === 'then') {
            const answer = {
              data: [],
              error: null,
              count: 0,
              ...tables[table],
            };
            return (resolve: (value: unknown) => void) => resolve(answer);
          }
          return (...args: unknown[]) => {
            calls.push([method, ...args]);
            if (method === 'maybeSingle') {
              reads[table]?.pop();
              return Promise.resolve({ data: role, error: null });
            }
            return query;
          };
        },
      }
    );
    reads[table] = [...(reads[table] ?? []), calls];
    return query;
  };
  const client = { from, schema: () => ({ from }) };
  mocks.createAdminClient.mockReturnValue(client);
  return { client: client as never, reads };
}

const pages = [
  [
    'users',
    (searchParams = {}) =>
      UsersPage({ searchParams: Promise.resolve(searchParams) }),
    'platform_user_roles',
  ],
  [
    'whitelist',
    (searchParams = {}) =>
      WhitelistPage({
        params: Promise.resolve({ wsId: 'nova' }),
        searchParams: Promise.resolve(searchParams),
      }),
    'platform_email_roles',
  ],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ id: 'manager-1' });
});

describe.each(pages)('%s page', (_name, render, table) => {
  const listReads = (reads: Record<string, Call[][]>) =>
    (reads[table] ?? []).filter((calls) => calls.length > 0);

  it.each([
    [null, 'redirect:/not-whitelisted'],
    [{ ...MANAGER, enabled: false }, 'redirect:/not-whitelisted'],
    [{ ...MANAGER, allow_role_management: false }, 'redirect:/home'],
    [
      {
        enabled: true,
        allow_challenge_management: true,
        allow_manage_all_challenges: true,
        allow_role_management: false,
      },
      'redirect:/home',
    ],
  ])('reads no list for role %j', async (role, redirect) => {
    const { reads } = adminClient({ role });

    await expect(render()).rejects.toThrow(redirect);
    expect(listReads(reads)).toEqual([]);
  });

  it('sends a signed-out visitor to login', async () => {
    const { reads } = adminClient();
    mocks.getUser.mockResolvedValue(null);

    await expect(render()).rejects.toThrow('redirect:/login');
    expect(listReads(reads)).toEqual([]);
  });

  it('surfaces a failed read after one attempt', async () => {
    const error = new Error('column does not exist');
    const { reads } = adminClient({ tables: { [table]: { error } } });

    await expect(render()).rejects.toBe(error);
    expect(listReads(reads)).toHaveLength(1);
  });

  it('shows an empty page past the last row', async () => {
    const { reads } = adminClient({
      tables: { [table]: { error: { code: 'PGRST103' } } },
    });

    await expect(render({ page: '9' })).resolves.toBeTruthy();
    expect(listReads(reads)).toHaveLength(1);
  });

  it('reads one bounded page', async () => {
    const { reads } = adminClient();
    await render({ page: '3', pageSize: '5000' });

    expect(listReads(reads)[0]).toContainEqual(['range', 200, 299]);
  });
});

describe('getNovaUsers', () => {
  it('filters on the column that holds the account services', async () => {
    const { client, reads } = adminClient({
      tables: { platform_user_roles: { data: [USER], count: 1 } },
    });

    await expect(getNovaUsers(client, {})).resolves.toEqual({
      users: [{ ...USER, team_name: [] }],
      count: 1,
    });
    const calls = reads.platform_user_roles?.[0];
    expect(calls).toContainEqual([
      'contains',
      'users.user_private_details.services',
      ['NOVA'],
    ]);
    // Without both inner joins the filter keeps accounts outside Nova.
    const [, columns] = calls?.find(([method]) => method === 'select') ?? [];
    expect(String(columns).replace(/\s/g, '')).toBe(
      'enabled,allow_challenge_management,allow_manage_all_challenges,' +
        'allow_role_management,created_at,...users!inner(id,display_name,' +
        'avatar_url,...user_private_details!inner(email))'
    );
  });

  it('names the teams of each user', async () => {
    const { client } = adminClient({
      tables: {
        platform_user_roles: { data: [USER], count: 1 },
        nova_team_members: { data: [{ user_id: 'user-1', team_id: 'team-1' }] },
        nova_teams: { data: [{ id: 'team-1', name: 'Graphs' }] },
      },
    });

    const { users } = await getNovaUsers(client, {});
    expect(users[0]?.team_name).toEqual(['Graphs']);
  });

  it('searches Nova accounts by name and email as literal text', async () => {
    const { client, reads } = adminClient({
      tables: {
        user_private_details: { data: [{ user_id: 'user-1' }] },
        users: { data: [{ id: 'user-1' }, { id: 'user-2' }] },
      },
    });
    await getNovaUsers(client, { q: 'a_b%' });

    const pattern = '%a\\_b\\%%';
    expect(reads.user_private_details?.[0]).toEqual(
      expect.arrayContaining([
        ['contains', 'services', ['NOVA']],
        ['ilike', 'email', pattern],
        ['limit', 50],
      ])
    );
    expect(reads.users?.[0]).toEqual(
      expect.arrayContaining([
        ['contains', 'user_private_details.services', ['NOVA']],
        ['ilike', 'display_name', pattern],
        ['limit', 50],
      ])
    );
    expect(reads.platform_user_roles?.[0]).toContainEqual([
      'in',
      'user_id',
      ['user-1', 'user-2'],
    ]);
  });

  it.each(['user_private_details', 'users', 'nova_team_members', 'nova_teams'])(
    'surfaces a failed %s read',
    async (table) => {
      const error = new Error('read failed');
      const { client } = adminClient({
        tables: {
          platform_user_roles: { data: [USER], count: 1 },
          user_private_details: { data: [{ user_id: 'user-1' }] },
          nova_team_members: {
            data: [{ user_id: 'user-1', team_id: 'team-1' }],
          },
          [table]: { error },
        },
      });

      await expect(getNovaUsers(client, { q: 'lan' })).rejects.toBe(error);
    }
  );

  it('returns an empty page when a search matches nobody', async () => {
    const { client } = adminClient({
      tables: { platform_user_roles: { data: [USER], count: 1 } },
    });

    await expect(getNovaUsers(client, { q: 'nobody' })).resolves.toEqual({
      users: [],
      count: 0,
    });
  });

  it('searches the whitelist by email as literal text', async () => {
    const { reads } = adminClient();
    await WhitelistPage({
      params: Promise.resolve({ wsId: 'nova' }),
      searchParams: Promise.resolve({ q: 'a_b' }),
    });

    expect(reads.platform_email_roles?.[0]).toContainEqual([
      'ilike',
      'email',
      '%a\\_b%',
    ]);
  });

  it('keeps the role and enabled filters', async () => {
    const { client, reads } = adminClient();
    await getNovaUsers(client, { role: 'challenge_manager', enabled: 'false' });

    const filters = reads.platform_user_roles?.[0]?.filter(
      ([method]) => method === 'eq'
    );
    expect(filters).toEqual([
      ['eq', 'allow_challenge_management', true],
      ['eq', 'enabled', false],
    ]);
  });
});
