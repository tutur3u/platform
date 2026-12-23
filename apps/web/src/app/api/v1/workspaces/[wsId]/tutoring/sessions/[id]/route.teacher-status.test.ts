// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sessionId = 'f0747f37-bf6d-4263-a5df-a11c57bdc762';
const wsId = '5d23287f-9094-4714-b8e0-dcce877464a0';
const currentId = '00000000-0000-4000-8000-000000000001';
const nextId = '00000000-0000-4000-8000-000000000002';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  // Applied by another request after the route read the session.
  race: null as Record<string, unknown> | null,
}));
const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  listTeachers: vi.fn(),
  notifyCompletionSafely: vi.fn(),
}));

vi.mock('next/server', () => ({
  NextResponse: { json: Response.json },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/tutoring/route-access', () => ({
  createTutoringRequestClient: async () => ({}),
  resolveTutoringRouteAccess: async () => ({
    normalizedWsId: wsId,
    user: { id: 'actor' },
    permissions: { wsId, withoutPermission: () => false },
  }),
}));
vi.mock('@/lib/tutoring/completion-notification', () => ({
  notifyCompletionSafely: mocks.notifyCompletionSafely,
}));
vi.mock('@/lib/tutoring/linked-content', () => ({
  freezeLinkedLessonContent: async () => 'stored',
  LINKED_CONTENT_NOT_STORED: 'LINKED_CONTENT_NOT_STORED',
}));
vi.mock('@/lib/tutoring/teachers', () => ({
  listWorkspaceTeacherIds: mocks.listTeachers,
}));

// One stored row. Like PostgREST, a write reaches it only while every filter
// still matches, so a missing status pin shows up as a changed teacher.
const attemptedUpdate = vi.fn();
function sessionsQuery() {
  const filters: [string, unknown][] = [];
  let values: Row | null = null;
  const filter = (column: string, value: unknown) => {
    filters.push([column, value]);
    return builder;
  };
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: filter,
    is: filter,
    in: () => builder,
    neq: () => builder,
    update: (next: Row) => {
      attemptedUpdate(next);
      values = next;
      return builder;
    },
    maybeSingle: async () => {
      if (values && state.race) Object.assign(state.row, state.race);
      if (!filters.every(([column, value]) => state.row[column] === value))
        return { data: null, error: null };
      if (values) Object.assign(state.row, values);
      return { data: { ...state.row }, error: null };
    },
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.race = null;
  state.row = {
    id: sessionId,
    ws_id: wsId,
    attendance_status: 'PENDING',
    reason_type: 'CUSTOM',
    source_feedback_id: null,
    group_id: 'group',
    session_date: '2026-12-20',
    start_time: '09:30:00',
    duration_minutes: 60,
    student_user_id: 'student',
    teacher_user_id: currentId,
  };
  mocks.createAdminClient.mockResolvedValue({
    schema: () => ({ from: sessionsQuery }),
  });
  mocks.listTeachers.mockResolvedValue({
    error: null,
    teacherIds: new Set([currentId, nextId]),
  });
});

async function put(body: Row) {
  const { PUT } = await import('./route');
  return PUT(
    new Request('http://localhost/session', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: sessionId, wsId }) }
  );
}

const closed = ['DONE', 'NO_SHOW', 'CANCELLED'] as const;

describe('PUT changing the teacher of a tutoring session', () => {
  it('reassigns a pending session', async () => {
    expect((await put({ teacherUserId: nextId })).status).toBe(200);
    expect(state.row.teacher_user_id).toBe(nextId);
  });

  describe.each(closed)('when the session is %s', (status) => {
    beforeEach(() => {
      state.row.attendance_status = status;
    });

    it.each([
      ['another teacher', { teacherUserId: nextId }],
      ['no teacher', { teacherUserId: null }],
      [
        'another teacher while reopening',
        { teacherUserId: nextId, attendanceStatus: 'PENDING' },
      ],
    ])('refuses %s without writing', async (_label, body) => {
      const response = await put(body);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        message: 'Only pending sessions can change teacher',
      });
      expect(attemptedUpdate).not.toHaveBeenCalled();
    });

    it('refuses to assign a teacher when it has none', async () => {
      state.row.teacher_user_id = null;
      expect((await put({ teacherUserId: nextId })).status).toBe(409);
      expect(attemptedUpdate).not.toHaveBeenCalled();
    });

    it.each([currentId, null])(
      'still saves notes sent with the unchanged teacher %s',
      async (teacherUserId) => {
        state.row.teacher_user_id = teacherUserId;
        const response = await put({ teacherUserId, content: 'notes' });
        expect(response.status).toBe(200);
        expect(state.row).toMatchObject({
          attendance_status: status,
          content: 'notes',
          teacher_user_id: teacherUserId,
        });
      }
    );

    it('keeps the teacher when it leaves pending during the change', async () => {
      state.row.attendance_status = 'PENDING';
      state.race = { attendance_status: status };
      const response = await put({ teacherUserId: nextId });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        message: 'Session changed before the update',
      });
      expect(attemptedUpdate).toHaveBeenCalledTimes(1);
      expect(state.row).toMatchObject({
        attendance_status: status,
        teacher_user_id: currentId,
      });
    });
  });

  it.each([currentId, null])(
    'does not let a resent teacher %s undo a concurrent handover',
    async (teacherUserId) => {
      state.row.teacher_user_id = teacherUserId;
      state.race = { attendance_status: 'DONE', teacher_user_id: nextId };
      const response = await put({ teacherUserId, attendanceStatus: 'DONE' });
      expect(response.status).toBe(409);
      expect(state.row.teacher_user_id).toBe(nextId);
      expect(mocks.notifyCompletionSafely).not.toHaveBeenCalled();
    }
  );
});
