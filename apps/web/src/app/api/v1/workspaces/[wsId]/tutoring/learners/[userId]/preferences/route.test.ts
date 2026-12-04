// @vitest-environment node
import {
  serializeTutoringPolicyConfigRows,
  STANDARD_TUTORING_POLICY,
} from '@tuturuuu/internal-api/tutoring-policy';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const wsId = '5d23287f-9094-4714-b8e0-dcce877464a0';
const userId = '6e34398f-a1a5-4825-b9f1-eddf98857511';
const actorId = '7f454a90-b2b6-4936-8a02-fee0a9968622';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  learner: null as { id: string } | null,
  policyRows: [] as { id: string; value: string }[],
  preferenceRow: null as Row | null,
  preferenceError: null as { code: string } | null,
  upserts: [] as Row[],
  deletes: 0,
  permissions: new Set<string>(),
  enabled: true,
}));

function builder(result: () => unknown) {
  const chain: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'like', 'in', 'order', 'range'])
    chain[name] = () => chain;
  chain.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(result()).then(resolve);
  return chain;
}

const admin = {
  from: (table: string) => {
    const chain = builder(() =>
      table === 'workspace_configs'
        ? { data: state.policyRows, error: null }
        : { data: [], error: null }
    );
    chain.maybeSingle = async () => ({ data: state.learner, error: null });
    return chain;
  },
  schema: () => ({
    from: () => {
      const chain = builder(() => ({
        data: state.preferenceRow ? [state.preferenceRow] : [],
        error: state.preferenceError,
      }));
      chain.upsert = async (row: Row) => {
        state.upserts.push(row);
        return { error: state.preferenceError };
      };
      chain.delete = () =>
        builder(() => {
          state.deletes += 1;
          return { error: null };
        });
      return chain;
    },
  }),
};

vi.mock('next/server', () => ({
  connection: async () => {},
  NextResponse: { json: Response.json },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => admin,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: actorId } }),
}));
vi.mock('@/lib/tutoring/route-access', () => ({
  createTutoringRequestClient: async () => ({}),
  resolveTutoringRouteAccess: async () => ({
    normalizedWsId: wsId,
    user: null,
    permissions: state.enabled
      ? {
          withoutPermission: (permission: string) =>
            !state.permissions.has(permission),
        }
      : null,
  }),
}));

async function request(method: 'GET' | 'PUT', body?: unknown) {
  const route = await import('./route');
  const response = await route[method](
    new Request(
      `http://localhost/api/v1/workspaces/${wsId}/tutoring/learners/${userId}/preferences`,
      {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }
    ),
    { params: Promise.resolve({ wsId, userId }) }
  );
  if (!response) throw new Error(`${method} returned no response`);
  return response;
}

const reader = ['view_user_groups'];
const writer = ['view_user_groups', 'update_user_groups_scores'];

beforeEach(() => {
  state.learner = { id: userId };
  state.policyRows = serializeTutoringPolicyConfigRows({
    ...STANDARD_TUTORING_POLICY,
    campusOptions: ['CS1', 'CS2'],
  });
  state.preferenceRow = null;
  state.preferenceError = null;
  state.upserts = [];
  state.deletes = 0;
  state.permissions = new Set(writer);
  state.enabled = true;
});

describe('tutoring learner preferences API', () => {
  it('answers like an unknown workspace when tutoring is off', async () => {
    state.enabled = false;
    expect((await request('GET')).status).toBe(404);
    expect((await request('PUT', {})).status).toBe(404);
  });

  it('refuses an outsider without group access', async () => {
    state.permissions = new Set();
    expect((await request('GET')).status).toBe(403);
  });

  it('refuses a learner from another workspace', async () => {
    state.learner = null;
    expect((await request('GET')).status).toBe(404);
    expect((await request('PUT', { campusLabel: 'CS1' })).status).toBe(404);
    expect(state.upserts).toHaveLength(0);
  });

  it('lets a reader see but not edit, keeping a stored legacy campus', async () => {
    state.permissions = new Set(reader);
    state.preferenceRow = {
      user_id: userId,
      campus_label: 'Old campus',
      available_weekdays: [5, 3],
      skip_absence_make_up: true,
      note: null,
    };
    const response = await request('GET');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      available: true,
      canEdit: false,
      campusChoices: ['CS1', 'CS2', 'Old campus'],
      preferences: {
        campusLabel: 'Old campus',
        availableWeekdays: [3, 5],
        skipAbsenceMakeUp: true,
        note: null,
      },
    });
    expect((await request('PUT', { campusLabel: 'CS1' })).status).toBe(403);
    expect(state.upserts).toHaveLength(0);
  });

  it('reports the section unavailable before the migration applies', async () => {
    state.preferenceError = { code: 'PGRST205' };
    const body = await (await request('GET')).json();
    expect(body).toMatchObject({ available: false, canEdit: false });
    const put = await request('PUT', { campusLabel: 'CS1' });
    expect(put.status).toBe(503);
    expect(await put.json()).toMatchObject({
      code: 'TUTORING_LEARNER_PREFERENCES_UNAVAILABLE',
    });
  });

  it('refuses a campus outside the workspace list', async () => {
    const response = await request('PUT', { campusLabel: 'CS9' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'TUTORING_UNKNOWN_CAMPUS',
    });
    expect(state.upserts).toHaveLength(0);
  });

  it('saves normalized preferences for a writer', async () => {
    const response = await request('PUT', {
      campusLabel: 'CS2',
      availableWeekdays: [6, 0],
      skipAbsenceMakeUp: true,
      note: ' Weekends only ',
    });
    expect(response.status).toBe(200);
    expect(state.upserts).toEqual([
      expect.objectContaining({
        ws_id: wsId,
        user_id: userId,
        campus_label: 'CS2',
        available_weekdays: [0, 6],
        skip_absence_make_up: true,
        note: 'Weekends only',
        updated_by: actorId,
      }),
    ]);
  });

  it('removes the row when every setting is back to its default', async () => {
    const response = await request('PUT', {
      campusLabel: null,
      availableWeekdays: [],
      skipAbsenceMakeUp: false,
      note: '',
    });
    expect(response.status).toBe(200);
    expect(state.deletes).toBe(1);
    expect(state.upserts).toHaveLength(0);
  });

  it('rejects malformed input', async () => {
    expect((await request('PUT', { availableWeekdays: [1, 1] })).status).toBe(
      400
    );
  });
});
