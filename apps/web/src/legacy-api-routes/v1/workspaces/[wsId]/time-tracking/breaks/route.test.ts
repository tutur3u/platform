import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = '00000000-0000-4000-8000-000000000001';
const SESSION_ID = '00000000-0000-4000-8000-000000000002';
const BREAK_TYPE_ID = '00000000-0000-4000-8000-000000000003';

const state = vi.hoisted(() => ({
  breakTypeWorkspace: '',
  inserts: [] as Record<string, unknown>[],
}));

const admin = {
  from: (table: string) => {
    const filters: Record<string, unknown> = {};
    const query = {
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return query;
      },
      insert: (row: Record<string, unknown>) => {
        state.inserts.push(row);
        return query;
      },
      maybeSingle: async () => ({
        data:
          table === 'workspace_break_types' &&
          filters.id === BREAK_TYPE_ID &&
          filters.ws_id === state.breakTypeWorkspace
            ? { id: BREAK_TYPE_ID }
            : null,
        error: null,
      }),
      select: () => query,
      single: async () => ({ data: { id: 'row-1' }, error: null }),
    };
    return query;
  },
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => admin,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    supabase: {},
    user: { id: 'member-1' },
  }),
}));

import { POST } from './route';

const post = (body: object) =>
  POST(
    new NextRequest('http://localhost/api', {
      body: JSON.stringify({
        break_start: '2026-12-31T08:00:00.000Z',
        session_id: SESSION_ID,
        ...body,
      }),
      method: 'POST',
    }),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );

describe('POST time-tracking breaks', () => {
  beforeEach(() => {
    state.breakTypeWorkspace = WS_ID;
    state.inserts = [];
  });

  it('uses a break type of the workspace', async () => {
    expect((await post({ break_type_id: BREAK_TYPE_ID })).status).toBe(200);
    expect(state.inserts).toEqual([
      expect.objectContaining({ break_type_id: BREAK_TYPE_ID }),
    ]);
  });

  it('answers 400 for a break type outside the workspace', async () => {
    state.breakTypeWorkspace = 'other-workspace';

    expect((await post({ break_type_id: BREAK_TYPE_ID })).status).toBe(400);
    expect(state.inserts).toEqual([]);
  });

  it('needs no break type', async () => {
    expect((await post({ break_type_name: 'Lunch' })).status).toBe(200);
    expect(state.inserts).toEqual([
      expect.objectContaining({ break_type_id: null }),
    ]);
  });
});
