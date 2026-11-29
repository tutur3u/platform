import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  meeting: vi.fn(),
  update: vi.fn(),
  canManage: vi.fn(),
}));

vi.mock('@tuturuuu/utils/meet-guest-host-cache', () => ({
  invalidateMeetGuestHostCache: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' },
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({ eq: () => ({ single: () => mocks.meeting() }) }),
        }),
        update: (values: unknown) => {
          mocks.update(values);
          return {
            eq: () => ({
              eq: () => ({
                select: () => ({
                  single: async () => ({
                    data: { id: 'meeting', ...(values as object) },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        },
      }),
    },
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));
vi.mock('./_lib/recording-access', () => ({
  canManageLegacyRecording: mocks.canManage,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/realtime/meet', () => ({
  meetClassAttendanceEnabled: () => false,
}));
vi.mock('@/lib/meet/mira-evidence-erasure', () => ({
  deleteMeetingErasingMira: vi.fn(),
}));

import { PUT } from './route';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const MEETING = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.meeting.mockResolvedValue({
    data: { id: MEETING, creator_id: 'creator' },
    error: null,
  });
  mocks.canManage.mockResolvedValue(true);
});

const put = (body: unknown) =>
  PUT(
    new NextRequest(
      `http://localhost/api/v1/workspaces/${WS}/meetings/${MEETING}`,
      { method: 'PUT', body: JSON.stringify(body) }
    ),
    { params: Promise.resolve({ wsId: WS, meetingId: MEETING }) }
  );

it('renames without moving the meeting when no time is sent', async () => {
  expect((await put({ name: '  Weekly sync ' })).status).toBe(200);
  expect(mocks.update).toHaveBeenCalledWith({ name: 'Weekly sync' });
});

it('stores a new time when one is sent', async () => {
  await put({ name: 'Weekly sync', time: '2026-12-01T09:00:00.000Z' });
  expect(mocks.update).toHaveBeenCalledWith({
    name: 'Weekly sync',
    time: '2026-12-01T09:00:00.000Z',
  });
});

it('refuses people who are neither the creator nor a workspace admin', async () => {
  mocks.canManage.mockResolvedValue(false);
  expect((await put({ name: 'Renamed' })).status).toBe(403);
  expect(mocks.update).not.toHaveBeenCalled();
});

it.each([{ name: 42 }, { name: '   ' }, { name: 'x'.repeat(256) }])(
  'rejects invalid names %j',
  async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  }
);
