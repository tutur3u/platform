import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const BOARD = '22222222-2222-4222-8222-222222222222';
const TEMPLATE = '33333333-3333-4333-8333-333333333333';

const m = vi.hoisted(() => ({
  admin: { from: vi.fn() },
  canManage: vi.fn(),
  insert: vi.fn(),
  storedVisibility: 'private',
  update: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => m.admin,
  createClient: async () => ({}),
  createDynamicAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      permission === 'manage_projects' && m.canManage(),
  }),
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    supabase: null,
    user: { id: 'user-1' },
  }),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (fn: (req: NextRequest, auth: unknown, params: unknown) => unknown) =>
    (req: NextRequest) =>
      fn(
        req,
        { supabase: {}, user: { id: 'user-1' } },
        { templateId: TEMPLATE, wsId: WORKSPACE }
      ),
}));

import { POST } from '../task-boards/[boardId]/templates/route';
import { PATCH as patchRoute } from './[templateId]/route';

function boardQuery() {
  const query = {
    eq: () => query,
    is: () => query,
    select: () => query,
    single: async () => ({
      data: { id: BOARD, name: 'Board', task_lists: [] },
      error: null,
    }),
  };
  return query;
}

function templateQuery() {
  const filters = new Map<string, unknown>();
  let values: Record<string, unknown> | null = null;
  const query = {
    eq(column: string, value: unknown) {
      filters.set(column, value);
      return query;
    },
    insert: m.insert,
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

function request(method: string, body: unknown) {
  return new NextRequest('https://tasks.test/api', {
    body: JSON.stringify(body),
    method,
  });
}

const save = (visibility: string) =>
  POST(
    request('POST', { includeLabels: false, name: 'Template', visibility }),
    { params: Promise.resolve({ boardId: BOARD, wsId: WORKSPACE }) }
  );
const PATCH = patchRoute as unknown as (req: NextRequest) => Promise<Response>;
const edit = (body: unknown) => PATCH(request('PATCH', body));

describe('board template visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.storedVisibility = 'private';
    m.canManage.mockReturnValue(false);
    m.insert.mockResolvedValue({ error: null });
    m.admin.from.mockImplementation((table: string) =>
      table === 'board_templates' ? templateQuery() : boardQuery()
    );
  });

  it('requires manage_projects to save a public template', async () => {
    expect((await save('public')).status).toBe(403);
    expect(m.insert).not.toHaveBeenCalled();
  });

  it.each(['private', 'workspace'])(
    'lets any member save a %s template',
    async (visibility) => {
      expect((await save(visibility)).status).toBe(200);
      expect(m.insert).toHaveBeenCalledWith(
        expect.objectContaining({ visibility })
      );
    }
  );

  it('saves a public template with manage_projects', async () => {
    m.canManage.mockReturnValue(true);
    expect((await save('public')).status).toBe(200);
    expect(m.insert).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: 'public' })
    );
  });

  it('accepts only known visibility values', async () => {
    expect((await save('everyone')).status).toBe(400);
    expect(m.insert).not.toHaveBeenCalled();
  });

  it('requires manage_projects to change a template to public', async () => {
    expect((await edit({ visibility: 'public' })).status).toBe(403);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('changes a template to public with manage_projects', async () => {
    m.canManage.mockReturnValue(true);
    expect((await edit({ visibility: 'public' })).status).toBe(200);
    expect(m.update).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: 'public' })
    );
  });

  it('lets the owner rename a template that is already public', async () => {
    m.storedVisibility = 'public';
    const response = await edit({ name: 'New name', visibility: 'public' });
    expect(response.status).toBe(200);
    expect(m.update).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'New name' })
    );
  });

  it('lets the owner make a public template private', async () => {
    m.storedVisibility = 'public';
    expect((await edit({ visibility: 'private' })).status).toBe(200);
  });
});
