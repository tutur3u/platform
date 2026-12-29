// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET as activity } from '@/legacy-api-routes/v1/workspaces/[wsId]/time-tracking/requests/[id]/activity/route';
import {
  GET as comments,
  POST,
} from '@/legacy-api-routes/v1/workspaces/[wsId]/time-tracking/requests/[id]/comments/route';
import {
  PATCH,
  DELETE,
} from '@/legacy-api-routes/v1/workspaces/[wsId]/time-tracking/requests/[id]/comments/[commentId]/route';

const m = vi.hoisted(() => ({
  parent: vi.fn(),
  permissions: vi.fn(),
  from: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: () => ({
    ok: true,
    user: { id: 'actor' },
    supabase: {},
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: () => ({ ok: true }),
  getPermissions: m.permissions,
}));
vi.mock('@tuturuuu/utils/co-member-names', () => ({
  resolveCoMemberNames: () => new Map(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => ({ schema: () => ({ from: m.from }) }),
}));
beforeEach(() => {
  vi.resetAllMocks();
  m.parent.mockResolvedValue({ data: { id: 'req', user_id: 'other' } });
  m.permissions.mockResolvedValue({ containsPermission: () => false });
  m.from.mockImplementation(() => ({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: () => ({ data: [] }),
    data: [],
    single: m.parent,
    maybeSingle: m.parent,
  }));
});
const context = {
  params: Promise.resolve({ wsId: 'team', id: 'req', commentId: 'comment' }),
};
function request(method: string) {
  return new NextRequest(
    'https://tuturuuu.com/api/v1/workspaces/team/time-tracking/requests/req?page=1&limit=10',
    {
      method,
      body:
        method === 'PATCH' || method === 'POST'
          ? JSON.stringify({ content: 'Comment' })
          : undefined,
    }
  );
}
const reads = [
  { route: 'history', handler: activity, method: 'GET' },
  { route: 'comments', handler: comments, method: 'GET' },
];
it.each([
  ...reads,
  { route: 'comments', handler: POST, method: 'POST' },
  { route: 'comment', handler: PATCH, method: 'PATCH' },
  { route: 'comment', handler: DELETE, method: 'DELETE' },
])(
  'respects request visibility on $method $route',
  async ({ handler, method }) => {
    expect((await handler(request(method), context)).status).toBe(404);
    expect(m.from).toHaveBeenCalledTimes(1);
  }
);
it.each(reads)(
  'returns 404 for an absent request on $route',
  async ({ handler, method }) => {
    m.parent.mockResolvedValue({ data: null, error: null });
    expect((await handler(request(method), context)).status).toBe(404);
    expect(m.permissions).not.toHaveBeenCalled();
    expect(m.from).toHaveBeenCalledTimes(1);
  }
);
it.each(reads)(
  'allows the owner to read via $route',
  async ({ handler, method }) => {
    m.parent.mockResolvedValue({ data: { id: 'req', user_id: 'actor' } });
    expect((await handler(request(method), context)).status).toBe(200);
    expect(m.permissions).not.toHaveBeenCalled();
  }
);
it.each(reads)(
  'allows a workspace manager to read via $route',
  async ({ handler, method }) => {
    m.permissions.mockResolvedValue({
      containsPermission: (right: string) =>
        right === 'manage_time_tracking_requests',
    });
    expect((await handler(request(method), context)).status).toBe(200);
    expect(m.permissions).toHaveBeenCalledWith({
      wsId: 'team',
      user: { id: 'actor' },
    });
  }
);
