import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdminClientMock = vi.fn();
const getPermissionsMock = vi.fn();
const resolveRequestActorAuthUidMock = vi.fn();
const resolveUserGroupRouteWorkspaceIdMock = vi.fn();

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof createAdminClientMock>) =>
    createAdminClientMock(...args),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: Parameters<typeof getPermissionsMock>) =>
    getPermissionsMock(...args),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: {
    error: vi.fn(),
  },
}));

vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  hasUserGroupInWorkspace: vi.fn(),
  resolveRequestActorAuthUid: (
    ...args: Parameters<typeof resolveRequestActorAuthUidMock>
  ) => resolveRequestActorAuthUidMock(...args),
  resolveUserGroupRouteWorkspaceId: (
    ...args: Parameters<typeof resolveUserGroupRouteWorkspaceIdMock>
  ) => resolveUserGroupRouteWorkspaceIdMock(...args),
}));

import { hasUserGroupInWorkspace } from '@tuturuuu/users-core/lib/user-groups/route-helpers';
import { GET, POST } from './route';

const wsId = '00000000-0000-0000-0000-000000000001';
const groupId = '00000000-0000-4000-8000-000000000101';
const sessionId = '00000000-0000-4000-8000-000000000201';
const secondSessionId = '00000000-0000-4000-8000-000000000202';
const userId = '00000000-0000-4000-8000-000000000301';
const date = '2026-01-12';

type Mark = {
  notes?: string | null;
  session_id: string | null;
  status: string;
  user_id: string;
};

function createAdminClientForSessions(
  sessions: Array<{ id: string; start_timezone: string; starts_at: string }>
) {
  const rpcMock = vi.fn().mockResolvedValue({ error: null });
  const sessionQuery = {
    eq: vi.fn(() => sessionQuery),
    gte: vi.fn(() => sessionQuery),
    lt: vi.fn().mockResolvedValue({ data: sessions, error: null }),
    select: vi.fn(() => sessionQuery),
  };

  return {
    rpcMock,
    sbAdmin: {
      schema: vi.fn(() => ({
        from: vi.fn(() => sessionQuery),
        rpc: rpcMock,
      })),
    },
  };
}

/** Keeps marks between a save and the next read, like the database. */
function createAttendanceStore(lessonIds: string[], marks: Mark[] = []) {
  const markQuery = () => {
    let rows = [...marks];
    const query: Record<string, unknown> = {
      is: () => {
        rows = marks.filter((mark) => mark.session_id === null);
        return query;
      },
      or: (filter: string) => {
        rows = marks.filter(
          (mark) =>
            mark.session_id === null ||
            filter.includes(`session_id.eq.${mark.session_id}`)
        );
        return query;
      },
      // Supabase builders are thenable.
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve),
    };
    for (const method of ['select', 'eq', 'in']) query[method] = () => query;
    return query;
  };
  const { rpcMock, sbAdmin } = createAdminClientForSessions(
    lessonIds.map((id, index) => ({
      id,
      starts_at: `${date}T0${index + 1}:00:00.000Z`,
      start_timezone: 'UTC',
    }))
  );
  rpcMock.mockImplementation(
    async (_: string, { p_payload }: { p_payload: Mark[] }) => {
      for (const { notes, session_id, status, user_id } of p_payload) {
        const index = marks.findIndex(
          (mark) => mark.user_id === user_id && mark.session_id === session_id
        );
        if (index >= 0) marks.splice(index, 1);
        if (status !== 'NONE')
          marks.push({ notes, session_id, status, user_id });
      }
      return { error: null };
    }
  );
  createAdminClientMock.mockResolvedValue({ ...sbAdmin, from: markQuery });
  return { marks, rpcMock };
}

const url = `http://localhost/api/v1/workspaces/${wsId}/user-groups/${groupId}/attendance`;
const context = { params: Promise.resolve({ groupId, wsId }) };
/** The phone's day view: it never names a lesson. */
const saveDay = (status: string) =>
  POST(
    new NextRequest(url, {
      body: JSON.stringify([{ date, status, user_id: userId }]),
      method: 'POST',
    }),
    context
  );
const readDay = (headers: Record<string, string> = {}) =>
  GET(new NextRequest(`${url}?date=${date}`, { headers }), context);

describe('reading back a day saved without naming a lesson', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPermissionsMock.mockResolvedValue({
      containsPermission: () => true,
      withoutPermission: () => false,
    });
    vi.mocked(hasUserGroupInWorkspace).mockResolvedValue(true);
    resolveUserGroupRouteWorkspaceIdMock.mockResolvedValue(wsId);
  });

  it.each([
    ['on the only lesson', [sessionId], sessionId],
    ['on a day without a lesson', [], null],
  ])(
    'returns the saved mark, and nothing once it is cleared: %s',
    async (_, lessonIds, savedOn) => {
      const { marks } = createAttendanceStore(lessonIds);

      expect((await saveDay('PRESENT')).status).toBe(200);
      await expect((await readDay()).json()).resolves.toEqual([
        expect.objectContaining({
          session_id: savedOn,
          status: 'PRESENT',
          user_id: userId,
        }),
      ]);

      expect((await saveDay('NONE')).status).toBe(200);
      await expect((await readDay()).json()).resolves.toEqual([]);
      expect(marks).toEqual([]);
    }
  );

  it('returns the new choice instead of an older mark without a lesson', async () => {
    createAttendanceStore(
      [sessionId],
      [{ session_id: null, status: 'PRESENT', user_id: userId }]
    );
    await expect((await readDay()).json()).resolves.toMatchObject([
      { status: 'PRESENT' },
    ]);

    await saveDay('ABSENT');

    // Installed phones keep the last row of a student, so there must be one.
    await expect((await readDay()).json()).resolves.toEqual([
      expect.objectContaining({ session_id: sessionId, status: 'ABSENT' }),
    ]);

    await saveDay('NONE');
    await expect((await readDay()).json()).resolves.toEqual([]);
  });

  it('tells a phone with several lessons that day to open one, in both languages', async () => {
    createAttendanceStore([sessionId, secondSessionId]);

    const response = await readDay({ authorization: 'Bearer phone-token' });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe('ATTENDANCE_LESSON_REQUIRED');
    expect(body.message).toContain('Hãy mở buổi học trong Lịch');
    expect(body.message).toContain('Open the lesson in Schedule');
  });

  it.each([
    ['the web app', {}],
    [
      'Contacts, whose proxy adds a bearer token',
      { authorization: 'Bearer app-session', cookie: 'session=1' },
    ],
  ])('still answers %s on a day with several lessons', async (_, headers) => {
    createAttendanceStore(
      [sessionId, secondSessionId],
      [
        { session_id: sessionId, status: 'ABSENT', user_id: userId },
        { session_id: null, status: 'PRESENT', user_id: userId },
      ]
    );

    const response = await readDay(headers as Record<string, string>);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject([
      { session_id: null, status: 'PRESENT' },
    ]);
  });
});

describe('user group attendance route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPermissionsMock.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'check_user_attendance',
    });
    resolveRequestActorAuthUidMock.mockResolvedValue(
      '00000000-0000-4000-8000-000000000401'
    );
    resolveUserGroupRouteWorkspaceIdMock.mockResolvedValue(wsId);
  });

  it('saves attendance rows against a session id', async () => {
    const { rpcMock, sbAdmin } = createAdminClientForSessions([
      {
        id: sessionId,
        starts_at: '2026-01-12T00:00:00.000Z',
        start_timezone: 'UTC',
      },
    ]);
    createAdminClientMock.mockResolvedValue(sbAdmin);

    const response = await POST(
      new NextRequest(
        `http://localhost/api/v1/workspaces/${wsId}/user-groups/${groupId}/attendance`,
        {
          body: JSON.stringify([
            {
              date: '2026-01-12',
              notes: 'On time',
              session_id: sessionId,
              status: 'PRESENT',
              user_id: userId,
            },
          ]),
          method: 'POST',
        }
      ),
      { params: Promise.resolve({ groupId, wsId }) }
    );

    expect(response.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledWith(
      'admin_save_user_group_attendance_with_audit_actor',
      expect.objectContaining({
        p_payload: [
          expect.objectContaining({
            session_id: sessionId,
            status: 'PRESENT',
            user_id: userId,
          }),
        ],
      })
    );
  });

  it('rejects session attendance when the session does not match the route group/date', async () => {
    const { rpcMock, sbAdmin } = createAdminClientForSessions([]);
    createAdminClientMock.mockResolvedValue(sbAdmin);

    const response = await POST(
      new NextRequest(
        `http://localhost/api/v1/workspaces/${wsId}/user-groups/${groupId}/attendance`,
        {
          body: JSON.stringify([
            {
              date: '2026-01-12',
              session_id: sessionId,
              status: 'PRESENT',
              user_id: userId,
            },
          ]),
          method: 'POST',
        }
      ),
      { params: Promise.resolve({ groupId, wsId }) }
    );

    expect(response.status).toBe(400);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('asks for a lesson when the class has several that day', async () => {
    const { rpcMock, sbAdmin } = createAdminClientForSessions([
      {
        id: sessionId,
        starts_at: '2026-01-12T02:00:00.000Z',
        start_timezone: 'UTC',
      },
      {
        id: secondSessionId,
        starts_at: '2026-01-12T10:00:00.000Z',
        start_timezone: 'UTC',
      },
    ]);
    createAdminClientMock.mockResolvedValue(sbAdmin);

    const response = await POST(
      new NextRequest(
        `http://localhost/api/v1/workspaces/${wsId}/user-groups/${groupId}/attendance`,
        {
          body: JSON.stringify([
            {
              date: '2026-01-12',
              notes: '',
              status: 'PRESENT',
              user_id: userId,
            },
          ]),
          method: 'POST',
        }
      ),
      { params: Promise.resolve({ groupId, wsId }) }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: 'ATTENDANCE_LESSON_REQUIRED',
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('refuses someone who may not mark attendance', async () => {
    getPermissionsMock.mockResolvedValue({ containsPermission: () => false });
    const response = await POST(
      new NextRequest(
        `http://localhost/api/v1/workspaces/${wsId}/user-groups/${groupId}/attendance`,
        { body: '[]', method: 'POST' }
      ),
      { params: Promise.resolve({ groupId, wsId }) }
    );

    expect(response.status).toBe(403);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });
});
