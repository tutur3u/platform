import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  own: false,
  lessons: [] as { id: string; starts_at: string; start_timezone: string }[],
  from: vi.fn(),
  writes: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: unknown,
        params: unknown
      ) => unknown
    ) =>
    (request: NextRequest, route: { params: unknown }) =>
      handler(request, { user: { id: 'actor' }, supabase: {} }, route.params),
}));
vi.mock('@tuturuuu/education-core/teach/api', () => ({
  requireTeachWorkspaceAccess: async () => ({
    normalizedWsId: 'workspace-a',
    sbAdmin: {
      from: state.from,
      schema: () => ({ from: state.from, rpc: state.writes }),
    },
  }),
  validateTeachCourse: async () => ({ id: 'course' }),
}));

import { POST } from '../app/api/v1/workspaces/[wsId]/teach/courses/[courseId]/attendance/route';

const userId = '00000000-0000-4000-8000-000000000001';
const courseId = '00000000-0000-4000-8000-000000000002';
beforeEach(() => {
  state.own = false;
  state.lessons = [];
  state.writes.mockReset().mockResolvedValue({ error: null });
  state.from.mockReset().mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      gte: () => query,
      lt: () => query,
      then: (resolve: (value: unknown) => void) =>
        resolve({
          data:
            table === 'workspace_user_groups_users' && state.own
              ? [{ user_id: userId }]
              : table === 'workspace_user_group_sessions'
                ? state.lessons
                : [],
          error: null,
        }),
    };
    return query;
  });
});
for (const status of ['PRESENT', 'NONE']) {
  it(`rejects an unassigned student before ${status} writes`, async () => {
    const response = await POST(
      new NextRequest('http://localhost/attendance', {
        method: 'POST',
        body: JSON.stringify([{ user_id: userId, status, date: '2026-10-26' }]),
      }),
      { params: { wsId: 'workspace-a', courseId } }
    );
    expect(response.status).toBe(404);
    expect(state.writes).not.toHaveBeenCalled();
  });
}
const lesson = (id: string, hour: number) => ({
  id,
  start_timezone: 'UTC',
  starts_at: `2026-10-26T${hour}:00:00Z`,
});
const mark = () =>
  POST(
    new NextRequest('http://localhost/attendance', {
      method: 'POST',
      body: JSON.stringify([
        { user_id: userId, status: 'PRESENT', date: '2026-10-26' },
      ]),
    }),
    { params: { wsId: 'workspace-a', courseId } }
  );
it("saves an assigned student on the day's only lesson, as the signed-in teacher", async () => {
  state.own = true;
  state.lessons = [lesson('lesson-1', 10)];
  const response = await mark();
  expect(response.status).toBe(200);
  expect(state.writes).toHaveBeenCalledExactlyOnceWith(
    'admin_save_user_group_attendance_with_audit_actor',
    expect.objectContaining({
      p_actor_auth_uid: 'actor',
      p_payload: [
        expect.objectContaining({ session_id: 'lesson-1', status: 'PRESENT' }),
      ],
      p_ws_id: 'workspace-a',
    })
  );
});
it('asks for a lesson when the class has several that day', async () => {
  state.own = true;
  state.lessons = [lesson('lesson-1', 10), lesson('lesson-2', 14)];
  const response = await mark();
  expect(response.status).toBe(400);
  await expect(response.json()).resolves.toMatchObject({
    code: 'ATTENDANCE_LESSON_REQUIRED',
  });
  expect(state.writes).not.toHaveBeenCalled();
});
