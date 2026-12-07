import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  meeting: vi.fn(),
  update: vi.fn(),
  canManage: vi.fn(),
  syncTitle: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@tuturuuu/utils/meet-guest-host-cache', () => ({
  invalidateMeetGuestHostCache: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' },
    supabase: {
      rpc: (...args: unknown[]) => mocks.rpc(...args),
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
vi.mock('@/lib/meet/linked-calendar-title', () => ({
  syncLinkedCalendarTitle: mocks.syncTitle,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  getWorkspaceKey: vi.fn(),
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
    data: { id: MEETING, creator_id: 'creator', name: 'Old name' },
    error: null,
  });
  mocks.canManage.mockResolvedValue(true);
  mocks.rpc.mockResolvedValue({ data: true, error: null });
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

it('retitles the linked Calendar event to the stored name', async () => {
  mocks.syncTitle.mockResolvedValue({ updated: 1, skipped: 0 });
  expect((await put({ name: '  Tuturuuu Strategic Planning ' })).status).toBe(
    200
  );
  expect(mocks.rpc).toHaveBeenCalledWith('has_workspace_permission', {
    p_ws_id: WS,
    p_user_id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
    p_permission: 'manage_calendar',
  });
  expect(mocks.syncTitle).toHaveBeenCalledWith(expect.anything(), {
    wsId: WS,
    meetingId: MEETING,
    previousName: 'Old name',
    name: 'Tuturuuu Strategic Planning',
  });
});

it('leaves the Calendar event alone for a caller without manage_calendar', async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  expect((await put({ name: 'Weekly sync' })).status).toBe(200);
  expect(mocks.update).toHaveBeenCalledWith({ name: 'Weekly sync' });
  expect(mocks.syncTitle).not.toHaveBeenCalled();
});

it('retitles from the name Meet replaced when Meet already stored the rename', async () => {
  // Meet's title route stores the new name first, so the stored name already
  // equals the new one when this route runs.
  mocks.meeting.mockResolvedValue({
    data: { id: MEETING, creator_id: 'creator', name: 'Weekly sync' },
    error: null,
  });
  await put({ name: 'Weekly sync', previousName: 'Standup' });
  expect(mocks.syncTitle).toHaveBeenCalledWith(expect.anything(), {
    wsId: WS,
    meetingId: MEETING,
    previousName: 'Standup',
    name: 'Weekly sync',
  });
});

it.each([{ previousName: 7 }, { previousName: 'x'.repeat(256) }])(
  'rejects an invalid previous name %j',
  async (extra) => {
    expect((await put({ name: 'Weekly sync', ...extra })).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  }
);

it('leaves the Calendar event alone when only the time changes', async () => {
  await put({ name: 'Old name', time: '2026-12-01T09:00:00.000Z' });
  expect(mocks.syncTitle).not.toHaveBeenCalled();
});

it('keeps the rename when retitling the Calendar event fails', async () => {
  mocks.syncTitle.mockRejectedValue(new Error('linked_calendar_update_failed'));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await put({ name: 'Weekly sync' })).status).toBe(200);
  expect(mocks.update).toHaveBeenCalledWith({ name: 'Weekly sync' });
  error.mockRestore();
});
