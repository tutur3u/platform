import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = '00000000-0000-4000-8000-000000000123';
const BOARD_ID = '00000000-0000-4000-8000-000000000456';
const USER_ID = '00000000-0000-4000-8000-000000000999';

const mocks = vi.hoisted(() => ({
  creatorId: '',
  permitted: false,
  update: vi.fn(),
  updateFilters: [] as [string, unknown][],
}));

const supabase = {
  from: () => ({
    select: () => {
      const query = {
        eq: () => query,
        single: async () => ({
          data: { creator_id: mocks.creatorId, deleted_at: null, id: BOARD_ID },
          error: null,
        }),
      };
      return query;
    },
    update: (values: unknown) => {
      mocks.update(values);
      const query = {
        eq: (column: string, value: unknown) => {
          mocks.updateFilters.push([column, value]);
          return query;
        },
        error: null,
      };
      return query;
    },
  }),
};

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        auth: unknown,
        params: unknown
      ) => Promise<Response>
    ) =>
    async (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(
        request,
        { supabase, user: { id: USER_ID } },
        await context.params
      ),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (id: string) =>
      mocks.permitted && id === 'manage_projects',
  }),
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

import { POST } from './route';

describe('workspace boards/[boardId]/trash route', () => {
  beforeEach(() => {
    mocks.update.mockClear();
    mocks.updateFilters.length = 0;
  });

  it.each([
    ['the creator', USER_ID, false, 200],
    ['a member with manage_projects', 'someone-else', true, 200],
    ['another member', 'someone-else', false, 403],
  ])('answers %s', async (_name, creatorId, permitted, status) => {
    mocks.creatorId = creatorId;
    mocks.permitted = permitted;

    const response = await POST(
      new NextRequest('http://localhost/api', { method: 'POST' }),
      { params: Promise.resolve({ boardId: BOARD_ID, wsId: WS_ID }) }
    );

    expect(response.status).toBe(status);
    expect(mocks.update).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
    if (status === 200) {
      expect(mocks.updateFilters).toEqual([
        ['id', BOARD_ID],
        ['ws_id', WS_ID],
      ]);
    }
  });
});
