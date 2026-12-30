import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  signedIn: vi.fn(),
  member: vi.fn(),
  enabled: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({ from: mocks.from }),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.signedIn,
}));
vi.mock('@/lib/habit-trackers/access', async (original) => ({
  ...(await original<object>()),
  readHabitTrackerAccess: async () => ({ isOn: await mocks.enabled() }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.member,
}));

const ID = '11111111-1111-4111-8111-111111111111';
const READ = '2026-12-30T05:00:00.123456+00:00';
type Row = Record<string, unknown>;
let habit: Row;

/** The table of habits in memory. It answers with the rows that every filter lets through. */
function table() {
  const tests: [string, unknown][] = [];
  let changes: Row | undefined;
  const found = () => {
    const isIt = tests.every(([key, value]) => habit[key] === value);
    if (isIt && changes) Object.assign(habit, changes);
    return isIt ? { ...habit } : null;
  };
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      tests.push([key, value]);
      return query;
    },
    is: (key: string, value: unknown) => query.eq(key, value),
    update: (next: Row) => {
      changes = next;
      return query;
    },
    maybeSingle: async () => ({ data: found(), error: null }),
    single: async () => {
      const data = found();
      return { data, error: data ? null : { code: 'PGRST116' } };
    },
  };
  return query;
}

const restore = (wsId = 'ws-1', trackerId = ID) =>
  POST(new Request('http://localhost/restore', { method: 'POST' }), {
    params: Promise.resolve({ wsId, trackerId }),
  });

describe('restoring a habit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    habit = {
      id: ID,
      ws_id: 'ws-1',
      created_by: 'someone-else',
      name: 'Water',
      color: 'BLUE',
      input_schema: [],
      archived_at: READ,
      is_active: false,
      updated_at: READ,
    };
    mocks.from.mockImplementation(table);
    mocks.signedIn.mockResolvedValue({ user: { id: 'me' }, authError: null });
    mocks.member.mockResolvedValue({ ok: true });
    mocks.enabled.mockResolvedValue(true);
  });

  it('refuses signed-out people before it reads a habit', async () => {
    mocks.signedIn.mockResolvedValue({ user: null, authError: null });
    expect((await restore()).status).toBe(401);
    expect(mocks.member).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('refuses people outside the workspace before it reads a habit', async () => {
    mocks.member.mockResolvedValue({ ok: false });
    expect((await restore()).status).toBe(403);
    expect(mocks.member).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: 'ws-1', userId: 'me' })
    );
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('does not find a habit of another workspace', async () => {
    expect((await restore('ws-2')).status).toBe(404);
    expect(habit).toMatchObject({ archived_at: READ, is_active: false });
  });

  it('refuses an impossible ID, and a workspace without habits', async () => {
    expect((await restore('ws-1', 'habit-1')).status).toBe(400);
    mocks.enabled.mockResolvedValue(false);
    expect((await restore()).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  // As with editing and archiving: a workspace's habits belong to its members.
  it('lets any member restore a habit that another member made', async () => {
    const response = await restore();
    expect(response.status).toBe(200);
    expect((await response.json()).tracker).toMatchObject({ id: ID });
    expect(habit).toMatchObject({ archived_at: null, is_active: true });
  });
});
