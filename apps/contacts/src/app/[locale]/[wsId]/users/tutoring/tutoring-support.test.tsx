import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { STANDARD_TUTORING_POLICY } from '@tuturuuu/internal-api/tutoring-policy';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import viMessages from '../../../../../../messages/vi.json';
import { loadSupportPage, loadSupportRoster } from './tutoring-support';
import { TutoringSupportPanel } from './tutoring-support-panel';

const api = vi.hoisted(() => ({
  teachers: vi.fn(),
  groups: vi.fn(),
  members: vi.fn(),
  sessions: vi.fn(),
  permission: vi.fn(),
  policy: vi.fn(),
  assertActive: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaceUserGroups: api.groups,
  listWorkspaceUserGroupMembers: api.members,
  listTutoringSessions: api.sessions,
  checkWorkspacePermission: api.permission,
}));
vi.mock('@tuturuuu/internal-api/tutoring', () => ({
  listTutoringTeachers: api.teachers,
  getTutoringPolicy: api.policy,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  useWorkspaceActor: () => ({
    actorId: 'test-actor',
    assertActive: api.assertActive,
  }),
}));

const ws = 'synthetic';
const today = '2030-12-26';
const member = { id: 'one', full_name: 'Example', note: 'private' };
const support = { id: 'support', name: 'Support' };
const classroom = { id: 'class', name: 'Class A' };
const groups = [support, classroom];
const page = (data: unknown[]) => ({ data, count: data.length });
const session = {
  id: 'completed',
  student_user_id: member.id,
  group_id: classroom.id,
  session_date: '2030-12-25',
  start_time: '09:00',
  reason_type: 'WEAK_SUPPORT',
  attendance_status: 'DONE',
  content: 'private',
};

const policy = {
  ...STANDARD_TUTORING_POLICY,
  durationMinutes: 60,
  supportGroupIds: [support.id],
  tutorGroupIds: ['tutors'],
};
beforeEach(() => {
  vi.resetAllMocks();
  api.policy.mockResolvedValue({
    policy,
  });
  api.groups.mockImplementation((_ws, { userId }) =>
    page(userId ? groups : [support])
  );
  api.members.mockResolvedValue(page([member]));
  api.sessions.mockResolvedValue(page([]));
  api.permission.mockResolvedValue({ hasPermission: true });
});
afterEach(cleanup);

async function read() {
  const roster = await loadSupportRoster(ws, api.assertActive);
  return loadSupportPage(ws, roster, roster.learners, today, api.assertActive);
}

function mount(
  locale = 'en',
  onSchedule?: () => void,
  groupTags?: Map<string, string[]>
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale={locale}
        timeZone="UTC"
        messages={locale === 'en' ? en : viMessages}
      >
        <TutoringSupportPanel
          wsId={ws}
          today={today}
          onSchedule={onSchedule}
          groupTags={groupTags}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('joins by learner and class, retaining recent completions and the nearest pending date across months', async () => {
  api.groups
    .mockResolvedValueOnce(page([support]))
    .mockResolvedValue(
      page([
        ...groups,
        { id: 'other', name: 'Class A' },
        { id: 'old', archived: true },
        { id: 'staff', managers: [{ id: member.id }] },
        { id: 'tutors' },
      ])
    );
  const pending = {
    ...session,
    attendance_status: 'PENDING',
    reason_type: 'ABSENT_RECOVERY',
  };
  api.sessions.mockResolvedValue(
    page([
      session,
      { ...session, id: 'older', start_time: '08:00' },
      {
        ...session,
        id: 'different',
        student_user_id: 'two',
        session_date: today,
      },
      { ...pending, id: 'past' },
      { ...pending, id: 'later', session_date: '2031-01-12' },
      { ...pending, id: 'next', session_date: '2031-01-02' },
      {
        ...pending,
        id: 'cancelled',
        attendance_status: 'CANCELLED',
        session_date: today,
      },
    ])
  );
  const result = await read();
  expect(result.rows).toMatchObject([
    {
      group: classroom,
      last: { session_date: '2030-12-25', start_time: '09:00' },
      overdue: { session_date: '2030-12-25' },
      next: { session_date: '2031-01-02', reason_type: 'ABSENT_RECOVERY' },
    },
    { group: { id: 'other' }, hasHistory: false },
  ]);
  expect(JSON.stringify(result)).not.toContain('private');
  expect(api.sessions).toHaveBeenCalledWith(ws, {
    studentUserId: member.id,
    page: 1,
    pageSize: 100,
  });
});

it('reads history once per learner and lets each support group stand in for a missing class', async () => {
  const second = { id: 'support2', name: 'Second support group' };
  api.policy.mockResolvedValue({
    policy: {
      ...policy,
      supportGroupIds: [support.id, second.id],
      tutorGroupIds: [],
    },
  });
  api.groups.mockResolvedValue(page([support, second]));
  api.members.mockResolvedValue(
    page([
      member,
      { id: 'archived', archived: true },
      { id: 'teacher', role: 'TEACHER' },
    ])
  );
  api.sessions.mockResolvedValue(
    page([
      {
        ...session,
        group_id: second.id,
        attendance_status: 'PENDING',
        session_date: '2031-01-02',
      },
    ])
  );
  const schedule = vi.fn();
  mount('en', schedule);
  expect(await screen.findByText(second.name)).toBeVisible();
  expect(screen.getByText(support.name)).toBeVisible();
  expect(screen.getAllByText(member.full_name)).toHaveLength(2);
  expect(screen.getByText(/Already scheduled/)).toHaveTextContent(
    'Jan 2, 2031'
  );
  expect(api.sessions).toHaveBeenCalledTimes(1);
  const buttons = screen.getAllByRole('button', {
    name: en['ws-tutoring'].schedule_support,
  });
  expect(buttons).toHaveLength(2);
  const row = screen.getByText(second.name).closest('tr');
  if (!row) throw new Error('Missing support group row');
  fireEvent.click(
    within(row).getByRole('button', {
      name: en['ws-tutoring'].schedule_support,
    })
  );
  expect(schedule).toHaveBeenCalledWith(
    expect.objectContaining({
      groupId: second.id,
      studentUserId: member.id,
      reasonType: 'WEAK_SUPPORT',
    })
  );
});

it('explains denied access for an unlinked teacher without inferring empty history', async () => {
  api.permission.mockResolvedValue({ hasPermission: false });
  api.teachers.mockRejectedValue(
    Object.assign(new Error('Forbidden'), { status: 403 })
  );
  mount('en', vi.fn());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    en['ws-tutoring'].support_denied
  );
  expect(screen.queryByText(en['ws-tutoring'].support_no_sessions)).toBeNull();
  expect(
    screen.queryByRole('button', { name: en['ws-tutoring'].schedule_support })
  ).toBeNull();
});

it('pages 365 same-name learners and limits reads to four at once on the visible page', async () => {
  const members = Array.from({ length: 365 }, (_, i) => ({
    ...member,
    id: String(i),
  }));
  api.members.mockImplementation((_ws, _group, { offset, limit }) => ({
    ...page(members.slice(offset, offset + limit)),
    next: offset + limit < members.length ? offset + limit : undefined,
  }));
  const roster = await loadSupportRoster(ws, api.assertActive);
  expect(roster.learners).toHaveLength(365);
  expect(api.members).toHaveBeenCalledTimes(4);
  let active = 0;
  let peak = 0;
  api.sessions.mockImplementation(async () => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return page([]);
  });
  const visible = roster.learners.slice(350, 360);
  const result = await loadSupportPage(
    ws,
    roster,
    visible,
    today,
    api.assertActive
  );
  expect(result.rows.map((row) => row.learner)).toEqual(visible);
  expect(peak).toBe(4);
  expect(api.sessions).toHaveBeenCalledTimes(10);
});

it('reads later history pages and rejects incomplete results', async () => {
  const data = Array.from({ length: 100 }, (_, i) => ({
    ...session,
    id: String(i),
    attendance_status: 'NO_SHOW',
  }));
  api.sessions
    .mockResolvedValueOnce({ data, count: 101 })
    .mockResolvedValueOnce({ data: [session], count: 101 });
  expect((await read()).rows[0]?.last?.session_date).toBe(session.session_date);
  api.sessions
    .mockResolvedValueOnce({ data, count: 101 })
    .mockResolvedValueOnce({ data: [], count: 101 });
  await expect(read()).rejects.toThrow('Incomplete tutoring page');
});

it('stops when the group read is denied or the account changes', async () => {
  api.policy.mockRejectedValueOnce(new Error('Forbidden'));
  await expect(read()).rejects.toThrow('Forbidden');
  expect(api.members).not.toHaveBeenCalled();
  api.members.mockImplementationOnce(() => {
    api.assertActive.mockImplementation(() => {
      throw new Error('Changed');
    });
    return page([member]);
  });
  await expect(read()).rejects.toThrow('Changed');
  expect(api.sessions).not.toHaveBeenCalled();
});

it('marks limited history and never labels hidden sessions as absent', async () => {
  api.permission.mockResolvedValue({ hasPermission: false });
  mount();
  expect(
    await screen.findByText(en['ws-tutoring'].support_limited)
  ).toBeVisible();
  expect(screen.getByText(member.full_name)).toBeVisible();
  expect(screen.queryByText(en['ws-tutoring'].support_no_sessions)).toBeNull();
  expect(screen.queryByText(en['ws-tutoring'].support_no_upcoming)).toBeNull();
  expect(api.permission).toHaveBeenCalledWith(ws, 'view_payroll');
});

it('offers a fresh read after failure and shows the Vietnamese empty-history label only on success', async () => {
  api.sessions.mockRejectedValueOnce(new Error('Unavailable'));
  mount('vi');
  const t = viMessages['ws-tutoring'];
  expect(await screen.findByRole('alert')).toHaveTextContent(t.support_failed);
  expect(screen.queryByText(t.support_no_sessions)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t.retry }));
  expect(await screen.findByText(t.support_no_sessions)).toBeVisible();
  expect(screen.getByText('Cần kèm cặp')).toBeVisible();
});

it('discards a page when history access changes mid-read', async () => {
  api.permission.mockResolvedValueOnce({ hasPermission: false });
  await expect(read()).rejects.toThrow('Session access changed');
});

it('loads history on the visible page only and displays dates without notes', async () => {
  const members = Array.from({ length: 11 }, (_, i) => ({
    ...member,
    id: String(i),
    full_name: 'Example ' + String(i).padStart(2, '0'),
  }));
  api.members.mockResolvedValue(page(members));
  api.sessions.mockImplementation((_ws, { studentUserId }) =>
    page([
      { ...session, student_user_id: studentUserId },
      {
        ...session,
        id: 'upcoming',
        attendance_status: 'PENDING',
        student_user_id: studentUserId,
        session_date: '2031-01-02',
      },
    ])
  );
  mount();
  const t = en['ws-tutoring'];
  expect(await screen.findByText('Example 00')).toBeVisible();
  expect(api.sessions).toHaveBeenCalledTimes(10);
  expect(screen.queryByText('Example 10')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t.support_more }));
  expect(await screen.findByText('Example 10')).toBeVisible();
  expect(api.sessions).toHaveBeenCalledTimes(11);
  expect(screen.getByText('Dec 25, 2030')).toHaveAttribute(
    'datetime',
    session.session_date
  );
  expect(screen.getByText('Jan 2, 2031')).toHaveAttribute(
    'datetime',
    '2031-01-02'
  );
  expect(screen.queryByText('private')).toBeNull();
  expect(screen.getAllByText(t.weak_support)).toHaveLength(2);
});

it('schedules weak support even with a recent session and a pending make-up, scoped to the teacher', async () => {
  const schedule = vi.fn();
  api.permission.mockResolvedValue({ hasPermission: false });
  api.teachers.mockResolvedValue(page([{ id: 'self' }]));
  api.sessions.mockResolvedValue(
    page([
      session,
      {
        ...session,
        id: 'waiting',
        reason_type: 'ABSENT_RECOVERY',
        attendance_status: 'PENDING',
        session_date: '2031-01-02',
      },
    ])
  );
  mount('vi', schedule);
  const t = viMessages['ws-tutoring'];
  expect(await screen.findByText(t.support_self_only)).toBeVisible();
  expect(screen.getByText(/Đã có buổi ngày/)).toHaveTextContent('2031');
  expect(api.teachers).toHaveBeenCalledWith(ws, {
    tutorsOnly: false,
    pageSize: 2,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lên lịch' }));
  expect(schedule).toHaveBeenCalledExactlyOnceWith({
    groupId: classroom.id,
    studentUserId: member.id,
    studentLabel: member.full_name,
    reasonType: 'WEAK_SUPPORT',
    reasonDetail: '',
    content: '',
    sourceFeedbackId: null,
    sessionSlots: [
      {
        durationMinutes: 60,
        startTime: '',
        sessionDate: '',
        teacherUserId: 'self',
      },
    ],
  });
});

it('leaves teacher choice open and warns about an older unresolved session', async () => {
  const schedule = vi.fn();
  api.sessions.mockResolvedValue(
    page([{ ...session, attendance_status: 'PENDING' }])
  );
  mount('en', schedule);
  expect(await screen.findByText(/still pending/)).toHaveTextContent(
    'Dec 25, 2030'
  );
  fireEvent.click(
    screen.getByRole('button', { name: en['ws-tutoring'].schedule_support })
  );
  expect(schedule).toHaveBeenCalledWith(
    expect.objectContaining({
      reasonType: 'WEAK_SUPPORT',
      sessionSlots: [expect.objectContaining({ teacherUserId: '' })],
    })
  );
  expect(api.teachers).not.toHaveBeenCalled();
});

it('explains why a self-only account without a teacher profile cannot book', async () => {
  api.permission.mockResolvedValue({ hasPermission: false });
  api.teachers.mockResolvedValue(page([]));
  mount('en', vi.fn());
  expect(
    await screen.findByText(en['ws-tutoring'].support_no_teacher)
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: en['ws-tutoring'].schedule_support })
  ).toBeNull();
});

it('displays members without a booking action for readers', async () => {
  mount();
  expect(await screen.findByText(member.full_name)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: en['ws-tutoring'].schedule_support })
  ).toBeNull();
});

it('respects weak support editor restrictions before offering a draft', async () => {
  api.policy.mockResolvedValue({
    policy: { ...policy, restrictWeakContentEditors: true },
  });
  api.permission.mockImplementation((_ws, key) => ({
    hasPermission: key !== 'update_user_groups',
  }));
  mount('en', vi.fn());
  expect(
    await screen.findByText(en['ws-tutoring'].support_restricted)
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: en['ws-tutoring'].schedule_support })
  ).toBeNull();
});

it('keeps an excluded class visible without offering to schedule it', async () => {
  api.policy.mockResolvedValue({
    policy: {
      ...policy,
      groupExclusions: [
        {
          target: 'tag',
          match: 'exact',
          scope: 'weak_support',
          value: 'excluded',
        },
      ],
    },
  });
  mount('en', vi.fn(), new Map([[classroom.id, ['excluded']]]));
  expect(
    await screen.findByText(en['ws-tutoring'].support_excluded)
  ).toBeVisible();
  expect(screen.getByText(member.full_name)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: en['ws-tutoring'].schedule_support })
  ).toBeNull();
});

it('offers a first session without attendance or feedback', async () => {
  const schedule = vi.fn();
  mount('vi', schedule);
  expect(await screen.findByText('Chưa có buổi nào')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Lên lịch' }));
  expect(schedule).toHaveBeenCalledWith(
    expect.objectContaining({
      reasonType: 'WEAK_SUPPORT',
      groupId: classroom.id,
      studentUserId: member.id,
      sourceFeedbackId: null,
    })
  );
  expect(schedule.mock.calls[0]?.[0]).not.toHaveProperty('missedClassDate');
});
