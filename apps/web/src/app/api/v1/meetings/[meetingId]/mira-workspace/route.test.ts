import { NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: { id: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f' } as { id: string } | null,
  meeting: vi.fn(),
  member: vi.fn(),
  getUserById: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, connection: vi.fn() };
});
vi.mock('@/legacy-api-routes/v1/users/me/session-auth', () => ({
  CURRENT_USER_APP_SESSION_AUTH: {},
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: Request, context: { params: Promise<unknown> }) =>
      mocks.user
        ? context.params.then((params) =>
            handler(request, { user: mocks.user }, params)
          )
        : NextResponse.json({}, { status: 401 }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === 'workspace_meetings'
            ? { maybeSingle: mocks.meeting }
            : {
                eq: () => ({ eq: () => ({ maybeSingle: mocks.member }) }),
              },
      }),
    }),
    auth: { admin: { getUserById: mocks.getUserById } },
  }),
}));

import { GET } from './route';

const MEETING = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const get = (meetingId = MEETING) =>
  GET(new Request('http://localhost/api') as never, {
    params: Promise.resolve({ meetingId }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f' };
  mocks.meeting.mockResolvedValue({ data: { ws_id: WS }, error: null });
  mocks.member.mockResolvedValue({ data: null, error: null });
  mocks.getUserById.mockResolvedValue({ data: { user: null }, error: null });
});

it('returns the hosting workspace to its members', async () => {
  mocks.member.mockResolvedValue({ data: { user_id: 'x' }, error: null });
  const response = await get();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    meetingId: MEETING,
    workspaceId: WS,
  });
});

it('returns the hosting workspace to verified staff', async () => {
  mocks.getUserById.mockResolvedValue({
    data: {
      user: {
        id: mocks.user!.id,
        email: 'ops@tuturuuu.com',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        identities: [{ provider: 'email', identity_data: {} }],
      },
    },
    error: null,
  });
  expect((await get()).status).toBe(200);
});

it('answers outsiders, missing meetings and bad IDs with the same 404', async () => {
  expect((await get()).status).toBe(404);
  mocks.meeting.mockResolvedValue({ data: null, error: null });
  expect((await get()).status).toBe(404);
  expect((await get('not-a-uuid')).status).toBe(404);
});
