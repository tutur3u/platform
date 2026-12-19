import { describe, expect, it, vi } from 'vitest';
import {
  createTutoringSession,
  deleteTutoringSession,
  endTutoringWeakSupport,
  exportTutoringSessions,
  generateTutoringMessagePreview,
  getTutoringPolicy,
  isTutoringSchedulingConflictError,
  listTutoringQueue,
  listTutoringSessions,
  listTutoringTeachers,
  markTutoringSession,
  updateTutoringPolicy,
  TutoringSchedulingConflictError,
  updateTutoringSession,
} from './tutoring';
import type { TutoringPolicy } from './tutoring-policy';

const BASE = 'https://internal.example.com';

function setup(payload: unknown = {}) {
  const fetchMock = vi.fn().mockResolvedValue({
    headers: new Headers(),
    json: async () => payload,
    ok: true,
    status: 200,
  });
  return {
    fetchMock,
    options: {
      baseUrl: BASE,
      fetch: fetchMock as unknown as typeof fetch,
    },
  };
}

function call(fetchMock: ReturnType<typeof vi.fn>) {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return {
    body: init.body ? JSON.parse(String(init.body)) : undefined,
    cache: init.cache,
    contentType: new Headers(init.headers).get('content-type'),
    method: init.method ?? 'GET',
    url,
  };
}

describe('tutoring internal-api helpers', () => {
  it('reads the policy without caching, under the encoded workspace', async () => {
    const { fetchMock, options } = setup({ isConfigured: true, policy: {} });

    await expect(getTutoringPolicy('ws 1/x', options)).resolves.toEqual({
      isConfigured: true,
      policy: {},
    });

    expect(call(fetchMock)).toMatchObject({
      cache: 'no-store',
      method: 'GET',
      url: `${BASE}/api/v1/workspaces/ws%201%2Fx/tutoring/policy`,
    });
  });

  it('saves the policy with a JSON PUT', async () => {
    const { fetchMock, options } = setup({ policy: {} });
    const policy = { durationMinutes: 45 } as unknown as TutoringPolicy;

    await updateTutoringPolicy('ws-1', policy, options);

    expect(call(fetchMock)).toMatchObject({
      body: policy,
      contentType: 'application/json',
      method: 'PUT',
      url: `${BASE}/api/v1/workspaces/ws-1/tutoring/policy`,
    });
  });

  it('lists sessions with filters as query params and skips unset ones', async () => {
    const { fetchMock, options } = setup({ data: [] });

    await listTutoringSessions(
      'ws-1',
      {
        attendanceStatus: 'DONE',
        fromDate: '2026-10-01',
        page: 2,
        pageSize: 25,
        sortOrder: 'asc',
        teacherId: undefined,
      },
      options
    );

    const { cache, url } = call(fetchMock);
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/v1/workspaces/ws-1/tutoring/sessions');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      attendanceStatus: 'DONE',
      fromDate: '2026-10-01',
      page: '2',
      pageSize: '25',
      sortOrder: 'asc',
    });
    expect(cache).toBe('no-store');
  });

  it('lists sessions with no query string by default', async () => {
    const { fetchMock, options } = setup({ data: [] });

    await listTutoringSessions('ws-1', undefined, options);

    expect(call(fetchMock).url).toBe(
      `${BASE}/api/v1/workspaces/ws-1/tutoring/sessions`
    );
  });

  it('creates several learners sharing one teacher slot in a single POST', async () => {
    const { fetchMock, options } = setup({
      createdCount: 1,
      id: 'a',
      ids: ['a'],
    });
    const payload = {
      groupId: 'group-1',
      reasonType: 'ABSENT_RECOVERY' as const,
      sessions: [
        {
          durationMinutes: 45,
          sessionDate: '2026-10-05',
          startTime: '17:30',
          teacherUserId: 'teacher-1',
        },
      ],
      studentUserId: 'student-1',
    };

    await expect(
      createTutoringSession('ws-1', payload, options)
    ).resolves.toMatchObject({ createdCount: 1 });

    expect(call(fetchMock)).toMatchObject({
      body: payload,
      contentType: 'application/json',
      method: 'POST',
      url: `${BASE}/api/v1/workspaces/ws-1/tutoring/sessions`,
    });
  });

  it('updates and deletes one session by encoded id', async () => {
    const update = setup({ message: 'ok' });
    await updateTutoringSession(
      'ws-1',
      'session/1',
      { attendanceStatus: 'NO_SHOW', durationMinutes: 60 },
      update.options
    );
    expect(call(update.fetchMock)).toMatchObject({
      body: { attendanceStatus: 'NO_SHOW', durationMinutes: 60 },
      method: 'PUT',
      url: `${BASE}/api/v1/workspaces/ws-1/tutoring/sessions/session%2F1`,
    });

    const remove = setup({ message: 'ok' });
    await deleteTutoringSession('ws-1', 'session/1', remove.options);
    expect(call(remove.fetchMock)).toMatchObject({
      body: undefined,
      method: 'DELETE',
      url: `${BASE}/api/v1/workspaces/ws-1/tutoring/sessions/session%2F1`,
    });
  });

  it('marks a session and surfaces the linked-content warning', async () => {
    const { fetchMock, options } = setup({
      message: 'done',
      warning: 'LINKED_CONTENT_NOT_STORED',
    });

    await expect(
      markTutoringSession('ws-1', 's-1', 'DONE', options)
    ).resolves.toEqual({
      message: 'done',
      warning: 'LINKED_CONTENT_NOT_STORED',
    });

    expect(call(fetchMock)).toMatchObject({
      body: { attendanceStatus: 'DONE' },
      method: 'POST',
      url: `${BASE}/api/v1/workspaces/ws-1/tutoring/sessions/s-1/mark`,
    });
  });

  it('ends weak support for one learner in one class', async () => {
    const { fetchMock, options } = setup({ cleared: 2, message: 'ok' });
    const payload = { groupId: 'g-1', studentUserId: 'u-1' };

    await expect(
      endTutoringWeakSupport('ws-1', payload, options)
    ).resolves.toEqual({ cleared: 2, message: 'ok' });

    expect(call(fetchMock)).toMatchObject({
      body: payload,
      method: 'POST',
      url: `${BASE}/api/v1/workspaces/ws-1/tutoring/weak-support/end`,
    });
  });

  it('requests a parent message preview for the encoded session', async () => {
    const { fetchMock, options } = setup({ preview: 'Hello' });

    await expect(
      generateTutoringMessagePreview('ws-1', 'a/b', options)
    ).resolves.toEqual({ preview: 'Hello' });

    expect(call(fetchMock)).toMatchObject({
      method: 'POST',
      url: `${BASE}/api/v1/workspaces/ws-1/tutoring/sessions/a%2Fb/message-preview`,
    });
  });

  it('pages the queue with search text', async () => {
    const { fetchMock, options } = setup({ data: [] });

    await listTutoringQueue(
      'ws-1',
      { page: 3, pageSize: 10, q: 'an nguyen' },
      options
    );

    const { cache, url } = call(fetchMock);
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/v1/workspaces/ws-1/tutoring/queue');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      page: '3',
      pageSize: '10',
      q: 'an nguyen',
    });
    expect(cache).toBe('no-store');
  });

  it('exports payroll rows with total cong, keeping the fraction', async () => {
    const payroll = {
      data: [
        {
          completed_sessions: 1,
          teacher_name: 'Teacher',
          total_cong: 60 / 45,
          total_minutes: 60,
        },
      ],
      mode: 'payroll' as const,
    };
    const { fetchMock, options } = setup(payroll);

    const result = await exportTutoringSessions(
      'ws-1',
      { mode: 'payroll', teacherId: 'teacher-1' },
      options
    );

    expect(result).toEqual(payroll);
    if (result.mode === 'payroll') {
      expect(result.data[0]?.total_cong).toBeCloseTo(1.33, 2);
    }
    const { cache, url } = call(fetchMock);
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      mode: 'payroll',
      teacherId: 'teacher-1',
    });
    expect(cache).toBe('no-store');
  });

  it('lists teachers, passing the tutors-only flag', async () => {
    const { fetchMock, options } = setup({ data: [] });

    await listTutoringTeachers(
      'ws-1',
      { page: 1, q: 'lan', tutorsOnly: true },
      options
    );

    const { url } = call(fetchMock);
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/v1/workspaces/ws-1/tutoring/teachers');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      page: '1',
      q: 'lan',
      tutorsOnly: 'true',
    });
  });

  describe('scheduling conflicts', () => {
    function refuse(
      status: number,
      body: unknown,
      headers: Record<string, string> = {}
    ) {
      const response = {
        clone: () => response,
        headers: new Headers(headers),
        json: async () => {
          if (body === NOT_JSON) throw new SyntaxError('not json');
          return body;
        },
        ok: false,
        status,
      };
      const fetchMock = vi.fn().mockResolvedValue(response);
      return { baseUrl: BASE, fetch: fetchMock as unknown as typeof fetch };
    }
    const NOT_JSON = Symbol('not json');
    const refused = (options: ReturnType<typeof refuse>) =>
      createTutoringSession('ws-1', payload, options).catch(
        (reason: unknown) => reason as Record<string, unknown>
      );
    const conflict = {
      conflictType: 'teacher',
      durationMinutes: 60,
      sessionDate: '2026-12-20',
      startTime: '09:30',
      studentUserId: 'student-1',
      teacherUserId: 'teacher-1',
    };
    const payload = {
      groupId: 'group-1',
      reasonType: 'WEAK_SUPPORT' as const,
      sessions: [
        { durationMinutes: 60, sessionDate: '2026-12-20', startTime: '09:30' },
      ],
      studentUserId: 'student-1',
    };

    it('keeps the clashing sessions a create was refused for', async () => {
      const error = await createTutoringSession(
        'ws-1',
        payload,
        refuse(
          409,
          {
            code: 'SCHEDULING_CONFLICT',
            conflictSource: 'existing',
            conflicts: [conflict, { conflictType: 'room' }, null],
            message: 'Scheduling conflict detected with existing sessions',
          },
          { 'x-tuturuuu-guard-reason': 'g1' }
        )
      ).catch((reason: unknown) => reason);

      expect(isTutoringSchedulingConflictError(error)).toBe(true);
      expect(error).toBeInstanceOf(TutoringSchedulingConflictError);
      expect((error as TutoringSchedulingConflictError).conflicts).toEqual([
        conflict,
      ]);
      expect(error).toMatchObject({
        code: 'SCHEDULING_CONFLICT',
        conflictSource: 'existing',
        guardReason: 'g1',
        message: 'Scheduling conflict detected with existing sessions',
        status: 409,
      });
    });

    it('tells a clash inside the submission from one with a saved session', async () => {
      const error = await refused(
        refuse(409, {
          code: 'SCHEDULING_CONFLICT',
          conflictSource: 'submitted',
          conflicts: [conflict],
          message: 'Scheduling conflict detected in the submitted sessions',
        })
      );
      expect(error).toMatchObject({ conflictSource: 'submitted' });
      // Older servers send no source; those clashes were with saved sessions.
      const legacy = await refused(
        refuse(409, { code: 'SCHEDULING_CONFLICT', conflicts: [conflict] })
      );
      expect(legacy).toMatchObject({ conflictSource: 'existing' });
    });

    it('keeps a conflict refusal usable when its list is malformed', async () => {
      const error = await refused(
        refuse(409, { code: 'SCHEDULING_CONFLICT', conflicts: 'x' })
      );
      expect(isTutoringSchedulingConflictError(error)).toBe(true);
      expect(error).toMatchObject({ conflicts: [], status: 409 });
    });

    // Other 409s parse exactly as every internal API error does.
    it('keeps a nested envelope code (P1)', async () => {
      expect(
        (await refused(refuse(409, { error: { code: 'NESTED' } }))).code
      ).toBe('NESTED');
    });
    it('keeps an error string as the message (P2)', async () => {
      expect(
        (await refused(refuse(409, { error: 'Changed meanwhile' }))).message
      ).toBe('Changed meanwhile');
    });
    it('keeps the guard reason (P3)', async () => {
      expect(
        (
          await refused(
            refuse(409, { code: 'X' }, { 'x-tuturuuu-guard-reason': 'g1' })
          )
        ).guardReason
      ).toBe('g1');
    });
    it('keeps the retry hint (P4)', async () => {
      expect(
        (await refused(refuse(409, { code: 'X', retryAfter: 5 }))).retryAfter
      ).toBe(5);
    });
    it('survives a non-JSON body (P5)', async () => {
      const error = await refused(refuse(409, NOT_JSON));
      expect(error).toBeInstanceOf(Error);
      expect(error.status).toBe(409);
    });
    it('survives a JSON null body (P7)', async () => {
      const error = await refused(refuse(409, null));
      expect(error).toBeInstanceOf(Error);
      expect(error.status).toBe(409);
      expect(isTutoringSchedulingConflictError(error)).toBe(false);
    });

    it('keeps them for a rescheduled session too', async () => {
      const error = await updateTutoringSession(
        'ws-1',
        'session-1',
        { startTime: '09:30' },
        refuse(409, {
          code: 'SCHEDULING_CONFLICT',
          conflicts: [{ ...conflict, teacherUserId: null }],
          message: 'Scheduling conflict detected with existing sessions',
        })
      ).catch((reason: unknown) => reason);

      expect((error as TutoringSchedulingConflictError).conflicts).toEqual([
        { ...conflict, teacherUserId: null },
      ]);
    });

    it('leaves other refusals as plain API errors', async () => {
      const other = await createTutoringSession(
        'ws-1',
        payload,
        refuse(409, { code: 'OTHER', message: 'Changed meanwhile' })
      ).catch((reason: unknown) => reason);
      expect(isTutoringSchedulingConflictError(other)).toBe(false);
      expect(other).toMatchObject({
        code: 'OTHER',
        message: 'Changed meanwhile',
        status: 409,
      });

      const denied = await createTutoringSession(
        'ws-1',
        payload,
        refuse(403, { code: 'TUTORING_CONTENT_RESTRICTED', message: 'No' })
      ).catch((reason: unknown) => reason);
      expect(isTutoringSchedulingConflictError(denied)).toBe(false);
      expect(denied).toMatchObject({
        code: 'TUTORING_CONTENT_RESTRICTED',
        status: 403,
      });
    });
  });
});
