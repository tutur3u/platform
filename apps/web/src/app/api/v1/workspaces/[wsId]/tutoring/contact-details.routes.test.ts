// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PRIVATE_INFO = 'view_users_private_info';
const ownId = '00000000-0000-4000-8000-000000000001';
const learnerId = '00000000-0000-4000-8000-000000000002';
const groupId = '00000000-0000-4000-8000-000000000003';
const ownEmail = 'own@example.test';
const learnerEmail = 'learner@example.test';

const state = vi.hoisted(() => ({
  missing: [] as string[],
  link: { data: null, error: null } as { data: unknown; error: unknown },
}));

vi.mock('next/server', () => ({
  NextResponse: { json: Response.json },
  connection: async () => {},
}));
vi.mock('@/legacy-api-routes/head', () => ({
  createLegacyGetHandler: (handler: unknown) => handler,
  createLegacyHeadHandler: () => vi.fn(),
}));
vi.mock('@/lib/tutoring/route-access', () => ({
  resolveTutoringRouteAccess: async () => ({
    normalizedWsId: 'workspace',
    user: { id: 'actor' },
    permissions: {
      withoutPermission: (permission: string) =>
        state.missing.includes(permission),
    },
  }),
}));
vi.mock('@/lib/tutoring/linked-content', () => ({
  loadLinkedLessonContent: async () => new Map(),
  isLinkedContentSession: () => false,
}));
vi.mock('@/lib/tutoring/learner-preferences', () => ({
  readLearnerCampusMap: async () => new Map(),
  readWorkspaceLearnerPreferences: async () => ({
    data: new Map(),
    error: null,
  }),
}));
vi.mock('./queue/queue-lesson-content', () => ({
  loadQueueLessonNotes: async () => new Map(),
}));

// Nobody has a name, so every name falls back to the email when it is shown.
const person = (id: string, email: string) => ({
  id,
  full_name: null,
  display_name: null,
  email,
});
const learner = person(learnerId, learnerEmail);
const group = { id: groupId, name: 'Class A' };
const today = new Date().toISOString().slice(0, 10);
const rows: Record<string, Record<string, unknown>[]> = {
  user_feedbacks: [
    {
      id: 'feedback-1',
      content: 'Needs reading practice',
      group_id: groupId,
      user_id: learnerId,
      created_at: `${today}T00:00:00Z`,
      group,
      user: learner,
    },
  ],
  user_group_attendance: [
    {
      group_id: groupId,
      user_id: learnerId,
      date: today,
      group,
      user: learner,
    },
  ],
  workspace_tutoring_sessions: [
    {
      id: 'session-1',
      group_id: groupId,
      student_user_id: learnerId,
      teacher_user_id: ownId,
      session_date: '2026-10-01',
      start_time: '09:00',
      duration_minutes: 45,
      attendance_status: 'DONE',
      reason_type: 'CUSTOM',
      content: '',
      parent_message_preview: `Lesson for ${learnerEmail}`,
    },
  ],
  workspace_user_groups: [group],
  workspace_user_groups_users: [
    { group_id: groupId, user_id: learnerId, group, user: learner },
  ],
  workspace_users: [person(ownId, ownEmail), learner],
};

function query(table: string) {
  let data = rows[table] ?? [];
  const builder: Record<string, unknown> = {
    // Like the database, return a saved preview only when it is selected.
    select: (columns = '') => {
      if (!columns.includes('parent_message_preview'))
        data = data.map(({ parent_message_preview: _, ...row }) => row);
      return builder;
    },
    maybeSingle: async () => state.link,
    // biome-ignore lint/suspicious/noThenProperty: mirrors the query builder
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data, count: data.length, error: null }).then(resolve),
  };
  for (const method of [
    'eq',
    'gte',
    'lte',
    'in',
    'or',
    'like',
    'order',
    'range',
  ])
    builder[method] = () => builder;
  return builder;
}
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: query,
    schema: () => ({ from: query }),
  }),
}));

const context = { params: Promise.resolve({ wsId: 'workspace' }) };
const range = 'fromDate=2026-10-01&toDate=2026-10-31';

async function read(route: 'sessions' | 'export' | 'queue', search = '') {
  const { GET } =
    route === 'sessions'
      ? await import('./sessions/route')
      : route === 'export'
        ? await import('./export/route')
        : await import('./queue/route');
  const response = await GET(
    new Request(`http://localhost/tutoring/${route}?${search}`),
    context
  );
  expect(response?.status).toBe(200);
  return response!.json();
}

beforeEach(() => {
  state.missing = [];
  state.link = { data: { virtual_user_id: ownId }, error: null };
});

describe('with the contact details permission', () => {
  it('returns every email, also when the caller has no linked person', async () => {
    state.link = { data: null, error: null };

    expect((await read('sessions')).data[0]).toMatchObject({
      student: { email: learnerEmail },
      teacher: { email: ownEmail },
    });
    expect((await read('export', range)).data[0]).toMatchObject({
      student_name: learnerEmail,
      teacher_name: ownEmail,
    });
    expect((await read('queue')).data[0].student_name).toBe(learnerEmail);
  });
});

describe('without the contact details permission', () => {
  beforeEach(() => {
    state.missing = [PRIVATE_INFO];
  });

  it('lists sessions with only the email of the caller', async () => {
    const body = await read('sessions');

    expect(body.data[0]).toMatchObject({
      student: { id: learnerId, email: null },
      teacher: { id: ownId, email: ownEmail },
    });
    expect(JSON.stringify(body)).not.toContain(learnerEmail);
  });

  it('lists sessions without their saved parent message', async () => {
    const [session] = (await read('sessions')).data;

    expect(session.id).toBe('session-1');
    expect(session).not.toHaveProperty('parent_message_preview');
  });

  it('exports a placeholder instead of the email of someone else', async () => {
    expect((await read('export', range)).data[0]).toMatchObject({
      student_name: 'N/A',
      teacher_name: ownEmail,
    });
  });

  it.each(['payroll', 'report'])(
    'keeps the email of another teacher out of %s',
    async (mode) => {
      state.link = { data: { virtual_user_id: learnerId }, error: null };
      const body = await read('export', `${range}&mode=${mode}`);

      expect(body.data[0].teacher_name).toBe('N/A');
      expect(JSON.stringify(body)).not.toContain(ownEmail);
    }
  );

  it('queues a learner without showing or matching the email', async () => {
    const body = await read('queue');

    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      student_user_id: learnerId,
      student_name: 'Unknown',
    });
    expect(JSON.stringify(body)).not.toContain(learnerEmail);
    expect((await read('queue', `q=${learnerEmail}`)).count).toBe(0);
  });

  it.each([
    ['missing', { data: null, error: null }],
    [
      'unreadable',
      { data: { virtual_user_id: ownId }, error: new Error('db') },
    ],
  ])('shows no email when the own link is %s', async (_case, link) => {
    state.link = link;
    const body = await read('sessions');

    expect(body.data[0]).toMatchObject({
      student: { email: null },
      teacher: { email: null },
    });
  });
});
