// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sessionId = 'f0747f37-bf6d-4263-a5df-a11c57bdc762';
const wsId = '5d23287f-9094-4714-b8e0-dcce877464a0';
const ownId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';

const state = vi.hoisted(() => ({
  manager: true,
  sessionTeacher: '' as string | null,
  status: 'CANCELLED',
  existing: [] as Record<string, unknown>[],
}));
const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  notifyCompletionSafely: vi.fn(),
  freeze: vi.fn(),
  listTeachers: vi.fn(),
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
    permissions: {
      wsId,
      withoutPermission: (permission: string) =>
        permission === 'view_payroll' && !state.manager,
    },
  }),
}));
vi.mock('@/lib/tutoring/completion-notification', () => ({
  notifyCompletionSafely: mocks.notifyCompletionSafely,
}));
vi.mock('@/lib/tutoring/linked-content', () => ({
  freezeLinkedLessonContent: mocks.freeze,
  LINKED_CONTENT_NOT_STORED: 'LINKED_CONTENT_NOT_STORED',
}));
vi.mock('@/lib/tutoring/teachers', () => ({
  listWorkspaceTeacherIds: mocks.listTeachers,
}));

// The session being changed: CANCELLED by default, at 2026-12-20 09:30 for
// 60 minutes. List reads (the conflict lookups) return `state.existing`.
const writes = { update: vi.fn() };
const listed = vi.fn();
function sessionsQuery() {
  const filters: [string, unknown][] = [];
  const row = () => ({
    id: sessionId,
    attendance_status: state.status,
    reason_type: 'CUSTOM',
    source_feedback_id: null,
    group_id: 'group',
    session_date: '2026-12-20',
    start_time: '09:30:00',
    duration_minutes: 60,
    student_user_id: 'student',
    teacher_user_id: state.sessionTeacher,
  });
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return builder;
    },
    in: () => builder,
    is: () => builder,
    neq: () => builder,
    update: (values: unknown) => {
      writes.update(values);
      return builder;
    },
    maybeSingle: async () => ({ data: row(), error: null }),
    then: (resolve: (value: unknown) => unknown) => {
      listed(filters);
      return Promise.resolve({ data: state.existing, error: null }).then(
        resolve
      );
    },
  };
  return builder;
}

function install() {
  mocks.createAdminClient.mockResolvedValue({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { virtual_user_id: ownId },
              error: null,
            }),
          }),
        }),
      }),
    }),
    schema: () => ({ from: sessionsQuery }),
  });
}

// Booked while the session was cancelled: the same learner, same slot.
const rebooked = {
  id: 'rebooked',
  attendance_status: 'PENDING',
  group_id: 'group',
  session_date: '2026-12-20',
  start_time: '09:30:00',
  duration_minutes: 60,
  student_user_id: 'student',
  teacher_user_id: otherId,
};

beforeEach(() => {
  vi.clearAllMocks();
  state.manager = true;
  state.sessionTeacher = ownId;
  state.status = 'CANCELLED';
  state.existing = [];
  mocks.notifyCompletionSafely.mockResolvedValue(undefined);
  mocks.freeze.mockResolvedValue('stored');
  mocks.listTeachers.mockResolvedValue({
    error: null,
    teacherIds: new Set([ownId, otherId]),
  });
});

function request(body: Record<string, unknown>, method: string) {
  return new Request('http://localhost/session', {
    method,
    body: JSON.stringify(body),
  });
}
const params = { params: Promise.resolve({ id: sessionId, wsId }) };

async function mark(attendanceStatus: string) {
  const { POST } = await import('./mark/route');
  return POST(request({ attendanceStatus }, 'POST'), params);
}
async function put(body: Record<string, unknown>) {
  const { PUT } = await import('./route');
  return PUT(request(body, 'PUT'), params);
}

describe.each([
  ['mark', (status: string) => mark(status)],
  ['PUT', (status: string) => put({ attendanceStatus: status })],
])('restoring a cancelled session via %s', (_route, restore) => {
  it.each(['PENDING', 'DONE', 'NO_SHOW'])(
    'refuses %s when its slot was rebooked meanwhile',
    async (status) => {
      install();
      state.existing = [rebooked];
      const response = await restore(status);
      const body = await response.json();
      expect(response.status).toBe(409);
      expect(body).toMatchObject({
        code: 'SCHEDULING_CONFLICT',
        conflictSource: 'existing',
      });
      expect(body.conflicts[0]).toMatchObject({
        conflictType: 'student',
        sessionDate: '2026-12-20',
      });
      expect(writes.update).not.toHaveBeenCalled();
    }
  );

  it('restores it when the slot is still free', async () => {
    install();
    expect((await restore('PENDING')).status).toBe(200);
    expect(writes.update).toHaveBeenCalledTimes(1);
  });

  it('ignores a cancelled booking in the slot', async () => {
    install();
    state.existing = [{ ...rebooked, attendance_status: 'CANCELLED' }];
    expect((await restore('PENDING')).status).toBe(200);
  });

  it('does not look for clashes when the session stays cancelled', async () => {
    install();
    state.existing = [rebooked];
    expect((await restore('CANCELLED')).status).toBe(200);
    expect(listed).not.toHaveBeenCalled();
  });

  it('does not look for clashes when an active session changes status', async () => {
    install();
    state.status = 'PENDING';
    state.existing = [rebooked];
    expect((await restore('DONE')).status).toBe(200);
    expect(listed).not.toHaveBeenCalled();
  });
});

it('checks a teacher restoring their own cancelled session too', async () => {
  state.manager = false;
  install();
  state.existing = [rebooked];
  expect((await mark('DONE')).status).toBe(409);
  expect(writes.update).not.toHaveBeenCalled();
});
