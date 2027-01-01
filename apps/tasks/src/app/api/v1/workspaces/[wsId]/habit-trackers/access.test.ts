import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as askAccess } from '../habits/access/route';
import { GET as page } from './[trackerId]/entries/route';
import { DELETE, GET as read, PATCH } from './[trackerId]/route';
import { GET as list, POST } from './route';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  member: true,
  user: { id: 'me' },
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({
    from: mocks.from,
    rpc: async () => ({ data: [], error: null }),
  }),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    user: mocks.user,
    authError: null,
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: async () => ({ ok: mocks.member }),
}));

type Row = Record<string, unknown>;
type Failure = { code: string } | null;
const OPEN = '11111111-1111-4111-8111-111111111111';
const SECRET = '22222222-2222-4222-8222-222222222222';
const AT = '2026-12-30T05:00:00.123456+00:00';
let tables: Record<string, Row[]>;
let failures: Record<string, Failure>;

/** The tables in memory, with the filters that these routes use. */
function table(name: string) {
  const tests: ((row: Row) => boolean)[] = [];
  let changes: Row | undefined;
  let answered = false;
  const where = (test: (row: Row) => boolean) => {
    tests.push(test);
    return query;
  };
  const answer = () => {
    const error = failures[name] ?? null;
    if (error) return { data: null, error };
    const found = (tables[name] ?? []).filter((row) =>
      tests.every((test) => test(row))
    );
    if (changes) for (const row of found) Object.assign(row, changes);
    // The second page of a long list is empty.
    const data = answered ? [] : found;
    answered = true;
    return { data, error: null };
  };
  const one = async () => {
    const { data, error } = answer();
    return { data: data?.[0] ?? null, error };
  };
  const query = {
    select: () => query,
    order: () => query,
    limit: () => query,
    range: () => query,
    eq: (key: string, value: unknown) => where((row) => row[key] === value),
    is: (key: string, value: unknown) =>
      where((row) => (row[key] ?? null) === value),
    in: (key: string, all: unknown[]) => where((row) => all.includes(row[key])),
    gte: () => query,
    lte: () => query,
    insert: (next: Row) => {
      const row = {
        ...next,
        id: crypto.randomUUID(),
        created_at: AT,
        updated_at: AT,
      };
      tables[name]?.push(row);
      tests.push((one) => one === row);
      return query;
    },
    update: (next: Row) => {
      changes = next;
      return query;
    },
    maybeSingle: one,
    single: one,
    // biome-ignore lint/suspicious/noThenProperty: a query is awaited like this.
    then: (done: (value: unknown) => unknown) =>
      Promise.resolve(answer()).then(done),
  };
  return query;
}

const habit = (id: string, more: Row = {}): Row => ({
  ...{ id, ws_id: 'home', name: 'Water', color: 'BLUE', icon: 'Droplets' },
  ...{ created_by: 'me', tracking_mode: 'event_log', target_period: 'daily' },
  ...{ target_operator: 'gte', target_value: 2, primary_metric_key: 'glasses' },
  ...{ aggregation_strategy: 'sum', quick_add_values: [1] },
  input_schema: [{ key: 'glasses', label: 'Glasses', type: 'number' }],
  ...{ start_date: '2026-12-01', composer_config: {}, is_active: true },
  ...{ archived_at: null, created_at: AT, updated_at: AT, is_private: false },
  ...{ rest_days: [], weekly_days: null, plan_history: {} },
  ...more,
});
const asked = (method = 'GET', body?: unknown, query = 'private=include') =>
  new Request(`http://localhost/habits?${query}`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const at = (wsId: string, trackerId = SECRET) => ({
  params: Promise.resolve({ wsId, trackerId }),
});

beforeEach(() => {
  mocks.user.id = 'me';
  mocks.member = true;
  mocks.from.mockImplementation(table);
  failures = {};
  tables = {
    workspaces: [
      { id: 'home', personal: true },
      { id: 'team', personal: false },
    ],
    workspace_secrets: [],
    workspace_habit_trackers: [
      habit(OPEN),
      habit(SECRET, { name: 'Secret', is_private: true }),
      habit(OPEN, { ws_id: 'team' }),
    ],
  };
});

describe('where habit trackers are on', () => {
  const everyAnswer = async (wsId: string, trackerId: string) => {
    const fresh = { ...habit(OPEN), id: undefined };
    return [
      await askAccess(asked(), at(wsId)),
      await list(asked(), at(wsId)),
      await read(asked(), at(wsId, trackerId)),
      await page(asked('GET', null, 'limit=5'), at(wsId, trackerId)),
      await PATCH(asked('PATCH', { name: 'Tea' }), at(wsId, trackerId)),
      await POST(asked('POST', fresh), at(wsId)),
    ].map(({ status }) => status);
  };

  it('is every workspace, for an ordinary member, whatever the old setting says', async () => {
    const good = [200, 200, 200, 200, 200, 201];
    for (const value of [undefined, 'false', 'true']) {
      for (const wsId of ['home', 'team']) {
        tables.workspace_secrets = value
          ? [{ ws_id: wsId, name: 'ENABLE_HABITS', value }]
          : [];
        expect(await everyAnswer(wsId, OPEN)).toEqual(good);
      }
    }
    const { enabled } = await (await askAccess(asked(), at('team'))).json();
    expect(enabled).toBe(true);
  });

  it('is nowhere for somebody who is no member', async () => {
    mocks.member = false;
    for (const wsId of ['home', 'team']) {
      const before = structuredClone(tables);
      const answers = await everyAnswer(wsId, OPEN);
      for (const status of answers) expect([403, 404]).toContain(status);
      expect(tables).toEqual(before);
    }
  });

  it('keeps a habit of one workspace out of another', async () => {
    tables.workspace_habit_trackers = [habit(SECRET, { ws_id: 'home' })];
    expect((await read(asked(), at('team'))).status).toBe(404);
    expect(
      (await PATCH(asked('PATCH', { name: 'Tea' }), at('team'))).status
    ).toBe(404);
    const all = await (await list(asked(), at('team'))).json();
    expect(all.trackers).toEqual([]);
  });

  it('says so when the workspace cannot be read', async () => {
    failures = { workspaces: { code: '57014' } };
    expect((await list(asked(), at('home'))).status).toBe(500);
  });
});

describe('a private habit', () => {
  const names = async () => {
    const all = await (await list(asked(), at('home'))).json();
    return all.trackers.map((one: { tracker: Row }) => one.tracker.name);
  };

  it('is there for the person who made it, and for nobody else', async () => {
    expect(await names()).toEqual(['Water', 'Secret']);
    expect((await read(asked(), at('home'))).status).toBe(200);
    mocks.user.id = 'other';
    expect(await names()).toEqual(['Water']);
    const answers = [
      await read(asked(), at('home')),
      await page(asked(), at('home')),
      await page(asked('GET', null, 'limit=5'), at('home')),
      await PATCH(asked('PATCH', { is_private: false }), at('home')),
      await DELETE(asked('DELETE'), at('home')),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(404);
      expect(await answer.text()).not.toContain('Secret');
    }
    expect(tables.workspace_habit_trackers?.[1]).toMatchObject({
      ...{ is_private: true, archived_at: null },
    });
    // One that is not private belongs to all members, as before.
    expect((await read(asked(), at('home', OPEN))).status).toBe(200);
  });

  it('cannot be made in a team, which is never private', async () => {
    const all = await (await list(asked(), at('team'))).json();
    expect(all.supports_private).toBe(false);
    const { status } = await PATCH(
      asked('PATCH', { is_private: true }),
      at('team', OPEN)
    );
    expect(status).toBe(422);
    const fresh = { ...habit(OPEN), is_private: true };
    expect((await POST(asked('POST', fresh), at('team'))).status).toBe(422);
    expect(tables.workspace_habit_trackers?.[2]?.is_private).toBe(false);
  });

  it('is not found by the weight tools of Mira for somebody else', async () => {
    const weight = { name: 'Body Weight', use_case: 'body_weight' };
    tables.workspace_habit_trackers = [
      habit(SECRET, { ...weight, is_private: true }),
    ];
    // This is what `body-weight.ts` asks for, as the person who talks to Mira.
    const found = async () => {
      const query = 'scope=self&private=include';
      const answer = await list(asked('GET', null, query), at('home'));
      return (await answer.json()).trackers.length;
    };
    expect(await found()).toBe(1);
    mocks.user.id = 'other';
    expect(await found()).toBe(0);
  });

  it('stays on the device for now, and the answer says so', async () => {
    const own = await (await list(asked(), at('home'))).json();
    expect(own).toMatchObject({ supports_private: false, supports_plan: true });
    const fresh = { ...habit(OPEN), is_private: true };
    const answers = [
      await PATCH(asked('PATCH', { is_private: true }), at('home', OPEN)),
      await POST(asked('POST', fresh), at('home')),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(422);
      expect(await answer.text()).toContain("Private habits can't sync yet.");
    }
    expect(tables.workspace_habit_trackers).toHaveLength(3);
    expect(tables.workspace_habit_trackers?.[0]?.is_private).toBe(false);
  });
});
