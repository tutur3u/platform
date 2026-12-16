import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getRole: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/app-session', () => ({
  getNovaPlatformRole: (...args: unknown[]) => mocks.getRole(...args),
  requireNovaAppSessionUser: () => mocks.getUser(),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/components/custom-data-table', () => ({
  CustomDataTable: () => null,
}));
vi.mock('./columns', () => ({ getProblemColumns: vi.fn() }));
vi.mock('./createProblemDialog', () => ({ default: () => null }));
vi.mock('./filter', () => ({ default: () => null }));
vi.mock('./ProblemCardSkeleton', () => ({ default: () => null }));

import Page from './page';

const OWN = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const MANAGER = {
  allow_challenge_management: true,
  allow_manage_all_challenges: false,
  allow_role_management: false,
  enabled: true,
};

type Call = [method: string, ...args: unknown[]];

/** An admin client that records each table's filters and answers once. */
function adminClient({
  assigned = [OWN],
  challengesError = null,
  problemsError = null,
}: {
  assigned?: string[];
  challengesError?: object | null;
  problemsError?: object | null;
} = {}) {
  const reads: Record<string, Call[][]> = {};
  const results: Record<string, object> = {
    nova_challenge_manager_emails: {
      data: assigned.map((challenge_id) => ({ challenge_id })),
      error: null,
    },
    nova_challenges: { data: [], error: challengesError },
    nova_problems: { count: 0, data: [], error: problemsError },
  };
  const from = (table: string) => {
    const calls: Call[] = [];
    (reads[table] ??= []).push(calls);
    const query: object = new Proxy(
      {},
      {
        get: (_target, method: string) =>
          method === 'then'
            ? (resolve: (value: object) => void) => resolve(results[table]!)
            : (...args: unknown[]) => {
                calls.push([method, ...args]);
                return query;
              },
      }
    );
    return query;
  };
  mocks.createAdminClient.mockResolvedValue({ schema: () => ({ from }) });
  return reads;
}

const GLOBAL_MANAGER = { ...MANAGER, allow_manage_all_challenges: true };

const render = (params: Record<string, string | string[]> = {}) =>
  Page({ searchParams: Promise.resolve(params) });

describe('Nova problem management page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ email: 'manager@example.test', id: OWN });
    mocks.getRole.mockResolvedValue(MANAGER);
  });

  it('reads problems once and surfaces a database error', async () => {
    const failure = new Error('permission denied');
    const reads = adminClient({ problemsError: failure });

    await expect(render()).rejects.toBe(failure);
    expect(reads.nova_problems).toHaveLength(1);
  });

  it.each([
    [null, '/not-whitelisted'],
    [{ ...MANAGER, enabled: false }, '/not-whitelisted'],
    [{ ...MANAGER, allow_challenge_management: false }, '/home'],
  ])('reads no catalog data for role %o', async (role, path) => {
    const reads = adminClient();
    mocks.getRole.mockResolvedValue(role);

    await expect(render()).rejects.toThrow(`redirect:${path}`);
    expect(reads).toEqual({});
  });

  it('limits an assigned manager to their challenges', async () => {
    const reads = adminClient();
    await render();

    expect(reads.nova_problems?.[0]).toContainEqual([
      'in',
      'challenge_id',
      [OWN],
    ]);
    expect(reads.nova_challenges?.[0]).toContainEqual(['in', 'id', [OWN]]);
  });

  it('never queries a challenge the manager is not assigned to', async () => {
    const reads = adminClient();
    await render({ challengeId: OTHER });

    expect(reads.nova_problems).toBeUndefined();
  });

  it('lets a global manager filter any challenge', async () => {
    const reads = adminClient();
    mocks.getRole.mockResolvedValue(GLOBAL_MANAGER);
    await render({ challengeId: OTHER });

    expect(reads.nova_problems?.[0]).toContainEqual([
      'eq',
      'challenge_id',
      OTHER,
    ]);
    expect(reads.nova_challenge_manager_emails).toBeUndefined();
  });

  it('surfaces a challenge list error', async () => {
    const failure = new Error('permission denied');
    adminClient({ challengesError: failure });

    await expect(render()).rejects.toBe(failure);
  });

  it('queries no catalog table for a manager without challenges', async () => {
    const reads = adminClient({ assigned: [] });
    await render();

    expect(Object.keys(reads)).toEqual(['nova_challenge_manager_emails']);
  });

  it.each(['all', 'not-a-uuid', `${OWN},${OTHER}`])(
    'treats challengeId=%s as every managed challenge',
    async (challengeId) => {
      const assigned = adminClient();
      await render({ challengeId });
      expect(assigned.nova_problems?.[0]).toContainEqual([
        'in',
        'challenge_id',
        [OWN],
      ]);

      const global = adminClient();
      mocks.getRole.mockResolvedValue(GLOBAL_MANAGER);
      await render({ challengeId });
      const filters = global.nova_problems?.[0]?.map(([method]) => method);
      expect(filters).toEqual(['select', 'order', 'range']);
    }
  );

  it('shows an empty page past the last row', async () => {
    adminClient({ problemsError: { code: 'PGRST103' } });

    await expect(render({ page: '9'.repeat(15) })).resolves.toBeTruthy();
  });

  it('uses the first value of a repeated parameter', async () => {
    const reads = adminClient();
    await render({ page: ['2', '5'], q: ['graph', 'tree'] });

    expect(reads.nova_problems?.[0]).toContainEqual(['range', 10, 19]);
    expect(reads.nova_problems?.[0]).toContainEqual([
      'or',
      'title.ilike."%graph%",description.ilike."%graph%"',
    ]);
  });

  it('bounds paging and keeps search text inside one operand', async () => {
    const reads = adminClient();
    await render({ page: '-3', pageSize: '100000', q: 'a,id.not.is.null' });

    const calls = reads.nova_problems?.[0];
    expect(calls).toContainEqual(['range', 0, 99]);
    expect(calls).toContainEqual([
      'or',
      'title.ilike."%a,id.not.is.null%",description.ilike."%a,id.not.is.null%"',
    ]);
  });
});
