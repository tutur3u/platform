import { beforeEach, expect, it, vi } from 'vitest';
import { createFakeSupabase } from '@/test/fake-supabase';

const state = vi.hoisted(() => ({
  admin: null as unknown,
  enabled: new Set<string>(['workspace-a', 'workspace-b']),
  user: null as { id: string } | null,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => state.user,
}));
vi.mock('@tuturuuu/education-core/tulearn/service', () => ({
  hasEducationEnabled: async (wsId: string) => state.enabled.has(wsId),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => state.admin,
}));

import { GET } from './route';

const link = (overrides: Record<string, unknown> = {}) => ({
  accepted_at: null,
  created_at: '2026-11-01T00:00:00.000Z',
  id: 'link-1',
  parent_user_id: 'parent',
  revoked_at: null,
  status: 'pending',
  student_platform_user_id: 'student-platform',
  student_workspace_user_id: 'student-ws',
  ws_id: 'workspace-a',
  ...overrides,
});

function setup(
  links: Record<string, unknown>[],
  { bound = true }: { bound?: boolean } = {}
) {
  state.admin = createFakeSupabase({
    tulearn_parent_student_links: links,
    workspace_user_linked_users: bound
      ? [
          {
            platform_user_id: 'student-platform',
            virtual_user_id: 'student-ws',
            ws_id: 'workspace-a',
          },
        ]
      : [],
    workspace_users: [
      {
        birthday: '2015-01-01',
        display_name: 'Minh',
        email: 'learner@synthetic.invalid',
        full_name: 'Nguyen Van Minh',
        id: 'student-ws',
        phone: '0000000000',
        ws_id: 'workspace-a',
      },
    ],
    workspaces: [
      { id: 'workspace-a', name: 'Synthetic School' },
      { id: 'workspace-b', name: 'Other School' },
    ],
  }) as never;
  return state.admin as ReturnType<typeof createFakeSupabase>;
}

beforeEach(() => {
  state.user = { id: 'parent' };
  state.enabled = new Set(['workspace-a', 'workspace-b']);
});

it('rejects requests without a Learn session', async () => {
  state.user = null;
  setup([link()]);
  const response = await GET();
  expect(response.status).toBe(401);
});

it('returns only minimal fields for the caller own pending links', async () => {
  setup([link()]);
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    links: [
      {
        createdAt: '2026-11-01T00:00:00.000Z',
        id: 'link-1',
        learnerName: 'Minh',
        verifiable: true,
        workspaceId: 'workspace-a',
        workspaceName: 'Synthetic School',
      },
    ],
  });
});

it('never lists another parent links or non-pending links', async () => {
  setup([
    link({ id: 'other-parent', parent_user_id: 'someone-else' }),
    link({ id: 'active', status: 'active' }),
    link({ id: 'revoked', status: 'revoked' }),
  ]);
  const response = await GET();
  expect(await response.json()).toEqual({ links: [] });
});

it('hides links in workspaces without education enabled', async () => {
  state.enabled = new Set(['workspace-b']);
  setup([link()]);
  const response = await GET();
  expect(await response.json()).toEqual({ links: [] });
});

it('flags links whose learner was re-linked as not verifiable', async () => {
  setup([link()], { bound: false });
  const body = await (await GET()).json();
  expect(body.links[0].verifiable).toBe(false);
});

it('shows one proposal per learner when duplicates exist', async () => {
  setup([
    link({ created_at: '2026-11-02T00:00:00.000Z', id: 'newer' }),
    link({ id: 'older' }),
  ]);
  const body = await (await GET()).json();
  expect(body.links.map((row: { id: string }) => row.id)).toEqual(['newer']);
});

it('falls back to the full name and never writes', async () => {
  const admin = setup([link()]);
  const learner = admin.rows('workspace_users')[0] as Record<string, unknown>;
  learner.display_name = '  ';
  const body = await (await GET()).json();
  expect(body.links[0].learnerName).toBe('Nguyen Van Minh');
  expect(admin.writes).toEqual([]);
});

it('returns a generic error when the lookup fails', async () => {
  state.admin = {
    from: () => {
      throw new Error('boom');
    },
  };
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await GET();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    message: 'Failed to load parent links',
  });
  spy.mockRestore();
});
