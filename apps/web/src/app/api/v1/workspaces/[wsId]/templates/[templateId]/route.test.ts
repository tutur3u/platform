import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const TEMPLATE = '33333333-3333-4333-8333-333333333333';

const m = vi.hoisted(() => ({
  canManage: vi.fn(),
  storedVisibility: 'private',
  update: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: () => templateQuery() }),
  createClient: async () => ({}),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    user: { id: 'user-1' },
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      permission === 'manage_projects' && m.canManage(),
  }),
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

import { PATCH } from '@/legacy-api-routes/v1/workspaces/[wsId]/templates/[templateId]/route';

function templateQuery() {
  const filters = new Map<string, unknown>();
  let values: Record<string, unknown> | null = null;
  const query = {
    eq(column: string, value: unknown) {
      filters.set(column, value);
      return query;
    },
    async maybeSingle() {
      const wanted = filters.get('visibility');
      if (wanted && wanted !== m.storedVisibility) {
        return { data: null, error: null };
      }
      if (values) m.update(values);
      return {
        data: { id: TEMPLATE, visibility: m.storedVisibility, ...values },
        error: null,
      };
    },
    select: () => query,
    update(next: Record<string, unknown>) {
      values = next;
      return query;
    },
  };
  return query;
}

const edit = (body: unknown) =>
  PATCH(
    new NextRequest('https://app.test/api', {
      body: JSON.stringify(body),
      method: 'PATCH',
    }),
    { params: Promise.resolve({ templateId: TEMPLATE, wsId: WORKSPACE }) }
  );

describe('board template visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.storedVisibility = 'private';
    m.canManage.mockReturnValue(false);
  });

  it('requires manage_projects to change a template to public', async () => {
    expect((await edit({ visibility: 'public' })).status).toBe(403);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('changes a template to public with manage_projects', async () => {
    m.canManage.mockReturnValue(true);
    expect((await edit({ visibility: 'public' })).status).toBe(200);
    expect(m.update).toHaveBeenCalledOnce();
  });

  it('lets the owner rename a template that is already public', async () => {
    m.storedVisibility = 'public';
    const response = await edit({ name: 'New name', visibility: 'public' });
    expect(response.status).toBe(200);
    expect(m.update).toHaveBeenCalledOnce();
  });
});
