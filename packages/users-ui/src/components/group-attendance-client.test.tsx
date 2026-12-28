import { attendanceSessionRange } from './group-attendance-utils';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GroupAttendanceClient from './group-attendance-client';

const api = vi.hoisted(() => ({
  members: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  sessions: vi.fn(),
}));
/** Values that the address of the page already has. */
const address = vi.hoisted(() => ({}) as Record<string, string>);
const toast = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  getWorkspaceUserGroupAttendanceShowManagers: vi.fn().mockResolvedValue(false),
  listWorkspaceUserGroupAttendance: api.read,
  listWorkspaceUserGroupAttendanceMembers: api.members,
  listWorkspaceUserGroupSessions: api.sessions,
  saveWorkspaceUserGroupAttendance: api.save,
}));
vi.mock('@tuturuuu/internal-api/user-group-attendance', () => ({
  filterWorkspaceUserGroupAttendanceMembers: (members: unknown) => members,
  workspaceUserGroupAttendanceShowManagersQueryKey: (wsId: string) => [
    'managers',
    wsId,
  ],
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('next/link', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('nuqs', async () => {
  const { useState } = await import('react');
  return {
    parseAsString: { withDefault: (value: string) => value },
    useQueryState: (key: string, initial: string) =>
      useState(address[key] ?? initial),
  };
});

const WARNING = 'unsaved_changes_message';

function lesson(id: string, title: string, hour: string) {
  return {
    description: null,
    descriptionJson: null,
    endsAt: `2026-10-17T${hour}:45:00Z`,
    endTimezone: 'Asia/Ho_Chi_Minh',
    files: [],
    groupId: 'group',
    groupName: 'Class',
    id,
    recurrenceInstanceDate: null,
    seriesId: null,
    source: null,
    startsAt: `2026-10-17T${hour}:00:00Z`,
    startTimezone: 'Asia/Ho_Chi_Minh',
    status: 'scheduled',
    tags: [],
    title,
  } as WorkspaceUserGroupSession;
}

const findButton = (name: string) =>
  screen.findByRole<HTMLButtonElement>('button', { name });
const tapDay = (day: string) => fireEvent.click(screen.getByText(day));
async function tapLesson(title: string) {
  fireEvent.click(await screen.findByText(title));
  // A new lesson replaces the member controls with skeletons during its read.
  await findButton('present');
}
async function tapButton(name: string) {
  fireEvent.click(await findButton(name));
}
// The month arrows are the only buttons without text.
const showNextMonth = () =>
  fireEvent.click(
    screen.getAllByRole('button').filter((button) => !button.textContent)[1]!
  );
const isMarkedPresent = () =>
  screen
    .getByRole('button', { name: 'present' })
    .getAttribute('aria-pressed') === 'true';
const note = () =>
  screen.getByLabelText<HTMLTextAreaElement>('notes_placeholder').value;

/** Opens 17 October with the morning lesson, one unsaved mark and a note. */
async function openWithUnsavedMark() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <GroupAttendanceClient
        canUpdateAttendance
        groupId="group"
        initialDate="2026-10-17"
        initialSessionRange={attendanceSessionRange(new Date(2026, 9, 1))}
        initialMembers={[{ full_name: 'Student', id: 'student' }]}
        initialSessions={[
          lesson('morning', 'Morning lesson', '02'),
          lesson('evening', 'Evening lesson', '11'),
        ]}
        initialShowManagers={false}
        wsId="workspace"
      />
    </QueryClientProvider>
  );
  await tapLesson('Morning lesson');
  await tapButton('present');
  fireEvent.change(screen.getByLabelText('notes_placeholder'), {
    target: { value: 'Left early' },
  });
  return client;
}

function expectMarkKept() {
  expect(screen.getByText('17/10/2026')).toBeDefined();
  expect(isMarkedPresent()).toBe(true);
  expect(note()).toBe('Left early');
}

async function expectSavedToMorningLesson() {
  await tapButton('save');
  await waitFor(() => expect(api.save).toHaveBeenCalled());
  expect(api.save.mock.lastCall?.[2]).toEqual([
    {
      date: '2026-10-17',
      notes: 'Left early',
      session_id: 'morning',
      status: 'PRESENT',
      user_id: 'student',
    },
  ]);
}

describe('GroupAttendanceClient unsaved marks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onlineManager.setOnline(true);
    api.read.mockReset().mockResolvedValue([]);
    api.save.mockReset().mockResolvedValue(undefined);
    api.sessions.mockReset().mockResolvedValue({ data: [] });
  });

  it.each([
    ['day', () => tapDay('18')],
    ['lesson', () => tapLesson('Evening lesson')],
  ])('stays when another %s is tapped', async (_target, tap) => {
    await openWithUnsavedMark();

    await tap();

    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(WARNING);
    expectMarkKept();
    await expectSavedToMorningLesson();
  });

  it('stays while a save is running and switches once it succeeds', async () => {
    let finishSave: () => void = () => {};
    api.save.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        })
    );
    await openWithUnsavedMark();
    await expectSavedToMorningLesson();

    tapDay('18');
    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(WARNING);
    expectMarkKept();

    await act(async () => finishSave());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'reset' })).toBeNull()
    );
    tapDay('18');

    expect(await screen.findByText('18/10/2026')).toBeDefined();
    expect(toast.warning).toHaveBeenCalledOnce();
  });

  it('keeps the marks and still refuses to switch after a failed save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.save.mockRejectedValueOnce(new Error('offline'));
    await openWithUnsavedMark();
    await tapButton('save');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await findButton('save');

    tapDay('18');
    await tapLesson('Evening lesson');

    expect(toast.warning).toHaveBeenCalledTimes(2);
    expectMarkKept();
    await expectSavedToMorningLesson();
  });

  it('keeps a draft locked after a schedule error until a successful retry', async () => {
    const client = await openWithUnsavedMark();
    api.sessions.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await client.refetchQueries({
        queryKey: ['workspace-user-group-sessions'],
      });
    });
    await screen.findByText('sessions_load_error');
    expectMarkKept();
    const button = (name: string) =>
      screen.getByRole<HTMLButtonElement>('button', { name });
    expect(button('save').disabled).toBe(true);
    expect(button('present').disabled).toBe(true);
    await tapButton('save');
    expect(api.save).not.toHaveBeenCalled();
    api.sessions.mockResolvedValue({
      data: [lesson('morning', 'Morning lesson', '02')],
    });
    await tapButton('retry');
    await waitFor(() => expect(button('save').disabled).toBe(false));
    await expectSavedToMorningLesson();
  });

  it('allows marks only after those of the lesson have loaded', async () => {
    await openWithUnsavedMark();
    await tapButton('reset');
    api.read.mockResolvedValue([
      {
        notes: 'Stored note',
        session_id: 'evening',
        status: 'PRESENT',
        user_id: 'student',
      },
    ]);
    onlineManager.setOnline(false);
    fireEvent.click(screen.getByText('Evening lesson'));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'present' })).toBeNull();

    await act(async () => onlineManager.setOnline(true));
    await tapButton('late');
    await tapButton('save');
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(api.save.mock.lastCall?.[2]).toEqual([
      {
        date: '2026-10-17',
        notes: 'Stored note',
        session_id: 'evening',
        status: 'LATE',
        user_id: 'student',
      },
    ]);
  });

  it('switches lesson and day after a reset', async () => {
    await openWithUnsavedMark();
    await tapButton('reset');

    await tapLesson('Evening lesson');
    await waitFor(() =>
      expect(api.read).toHaveBeenLastCalledWith('workspace', 'group', {
        date: '2026-10-17',
        sessionId: 'evening',
      })
    );
    tapDay('18');

    expect(await screen.findByText('18/10/2026')).toBeDefined();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('shows no message for the current day or lesson and keeps the mark', async () => {
    await openWithUnsavedMark();

    tapDay('17');
    await tapLesson('Morning lesson');

    expect(toast.warning).not.toHaveBeenCalled();
    expectMarkKept();
    await expectSavedToMorningLesson();
  });

  it('keeps the mark when only the month shown changes', async () => {
    // Both months refetch. Only the October range contains the marked lesson.
    const lessons = [
      lesson('morning', 'Morning lesson', '02'),
      lesson('evening', 'Evening lesson', '11'),
    ];
    api.sessions.mockImplementation(
      async (_wsId: string, { from, to }: { from: string; to: string }) => ({
        data: lessons.filter(
          ({ startsAt }) =>
            Date.parse(from) <= Date.parse(startsAt) &&
            Date.parse(startsAt) < Date.parse(to)
        ),
      })
    );
    const client = await openWithUnsavedMark();

    showNextMonth();
    await act(async () => {
      await client.refetchQueries({
        queryKey: ['workspace-user-group-sessions'],
        type: 'active',
      });
    });

    for (const month of [9, 10]) {
      expect(api.sessions).toHaveBeenCalledWith(
        'workspace',
        expect.objectContaining(
          attendanceSessionRange(new Date(2026, month, 1))
        )
      );
    }
    expect(screen.getByText('2026 / 11')).toBeDefined();
    expect(toast.warning).not.toHaveBeenCalled();
    expectMarkKept();
    await expectSavedToMorningLesson();
  });
});

it('still shows the phone number after the members were reloaded', async () => {
  api.members.mockResolvedValue({
    data: [{ full_name: 'Student after reload', id: 'student' }],
  });
  api.read.mockResolvedValue([]);
  api.sessions.mockResolvedValue({ data: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <GroupAttendanceClient
        canUpdateAttendance
        groupId="group"
        initialDate="2026-10-17"
        initialSessionRange={attendanceSessionRange(new Date(2026, 9, 1))}
        initialMembers={[
          { full_name: 'Student', id: 'student', phone: '0900000123' },
        ]}
        initialSessions={[lesson('morning', 'Morning lesson', '02')]}
        initialShowManagers={false}
        wsId="workspace"
      />
    </QueryClientProvider>
  );
  await tapLesson('Morning lesson');
  await screen.findByText('0900000123');

  await act(async () => {
    await client.refetchQueries({
      queryKey: ['workspaces', 'workspace', 'users', 'groups', 'group'],
      type: 'active',
    });
  });

  expect(await screen.findByText('Student after reload')).toBeDefined();
  expect(screen.getByText('0900000123')).toBeDefined();
});

describe('GroupAttendanceClient choice of lesson', () => {
  const CHOOSE = 'choose_lesson_first';
  const CANCELLED = 'cancelled_lesson_locked';

  /** A lesson on 26 December 2026 unless another day is given, in Vietnam. */
  function classAt(
    start: string,
    end: string,
    status: WorkspaceUserGroupSession['status'] = 'scheduled',
    day = '2026-12-26'
  ): WorkspaceUserGroupSession {
    return {
      ...lesson(`${day} ${start}`, `Lesson ${start}`, '00'),
      endsAt: new Date(`${day}T${end}:00+07:00`).toISOString(),
      startsAt: new Date(`${day}T${start}:00+07:00`).toISOString(),
      status,
    };
  }
  const early = classAt('07:00', '08:00');
  const evening = classAt('17:45', '19:15');
  const cancelled = classAt('19:00', '20:30', 'cancelled');

  const setClock = (time: string) =>
    vi.setSystemTime(new Date(`2026-12-26T${time}:00+07:00`));

  function pageWith(
    lessons: WorkspaceUserGroupSession[],
    props: Partial<React.ComponentProps<typeof GroupAttendanceClient>> = {}
  ) {
    const client = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    });
    const page = (
      <QueryClientProvider client={client}>
        <GroupAttendanceClient
          canUpdateAttendance
          groupId="group"
          initialDate="2026-12-26"
          initialSessionRange={attendanceSessionRange(new Date(2026, 11, 1))}
          initialMembers={[{ full_name: 'Student', id: 'student' }]}
          initialSessions={lessons}
          initialShowManagers={false}
          workspaceTimezone="Asia/Ho_Chi_Minh"
          wsId="workspace"
          {...props}
        />
      </QueryClientProvider>
    );
    return { client, page };
  }

  async function open(...[lessons, props]: Parameters<typeof pageWith>) {
    api.sessions.mockResolvedValue({ data: lessons });
    const { client, page } = pageWith(lessons, props);
    render(page);
    await findButton('present');
    /** Loads the day's lessons again, as the page does in the background. */
    return async (next: WorkspaceUserGroupSession[]) => {
      api.sessions.mockResolvedValue({ data: next });
      await act(async () => {
        await client.refetchQueries({
          queryKey: ['workspace-user-group-sessions'],
          type: 'active',
        });
      });
    };
  }

  const isLocked = () =>
    screen.getByRole<HTMLButtonElement>('button', { name: 'present' }).disabled;

  /** Marks the student and saves; returns the lesson the mark went to. */
  async function saveMark() {
    await tapButton('present');
    await tapButton('save');
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    return api.save.mock.lastCall?.[2][0].session_id;
  }

  function expectNothingChosen() {
    expect(isLocked()).toBe(true);
    expect(screen.getByText(CHOOSE)).toBeDefined();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    api.members.mockReset().mockResolvedValue({
      data: [{ full_name: 'Student', id: 'student' }],
    });
    api.read.mockReset().mockResolvedValue([]);
    api.save.mockReset().mockResolvedValue(undefined);
    api.sessions.mockReset();
    vi.useFakeTimers({ toFake: ['Date'] });
    setClock('17:50');
  });
  afterEach(() => {
    vi.useRealTimers();
    delete address.session;
  });

  it("opens today's lesson that is running now", async () => {
    await open([early, evening, cancelled]);

    expect(isLocked()).toBe(false);
    expect(screen.queryByText(CHOOSE)).toBeNull();
    expect(await saveMark()).toBe(evening.id);
  });

  it('opens the only lesson of another day that is not cancelled', async () => {
    const day = '2026-12-19';
    const held = classAt('17:45', '19:15', 'scheduled', day);
    await open([held, classAt('19:00', '20:30', 'cancelled', day)], {
      initialDate: day,
    });

    expect(screen.getByText('Lesson 19:00')).toBeDefined();
    expect(await saveMark()).toBe(held.id);
  });

  it('is locked without a message until it has looked for a lesson', () => {
    const sent = document.createElement('div');
    sent.innerHTML = renderToString(pageWith([evening]).page);

    const present = within(sent).getByRole<HTMLButtonElement>('button', {
      name: 'present',
    });
    expect(present.disabled).toBe(true);
    expect(sent.textContent).not.toContain(CHOOSE);
  });

  it('chooses nothing on another day with several lessons', async () => {
    const day = '2026-12-19';
    await open(
      [
        classAt('07:00', '08:00', 'scheduled', day),
        classAt('17:45', '19:15', 'scheduled', day),
      ],
      { initialDate: day }
    );

    expectNothingChosen();
  });

  it('chooses nothing while two lessons are close to each other', async () => {
    setClock('18:40');
    await open([classAt('17:30', '19:00'), classAt('19:00', '20:30')]);

    expectNothingChosen();
    await tapLesson('Lesson 19:00');
    expect(screen.queryByText(CHOOSE)).toBeNull();
    expect(await saveMark()).toBe('2026-12-26 19:00');
  });

  it("takes today from the workspace's time zone", async () => {
    setClock('09:00');
    await open([classAt('08:45', '10:00'), evening], {
      workspaceTimezone: 'America/New_York',
    });

    expectNothingChosen();
  });

  it('says that the chosen lesson is cancelled', async () => {
    await open([early, evening, cancelled]);
    await tapLesson('Lesson 19:00');
    await waitFor(() => expect(isLocked()).toBe(true));
    expect(screen.getByText(CANCELLED)).toBeDefined();
    expect(screen.queryByText(CHOOSE)).toBeNull();
  });

  it('shows the only lesson of a day even when it is cancelled', async () => {
    await open([cancelled]);

    expect(isLocked()).toBe(true);
    expect(screen.getByText(CANCELLED)).toBeDefined();
  });

  it('keeps the chosen lesson on the same day, a reload and later', async () => {
    const reload = await open([early, evening, cancelled]);
    await tapLesson('Lesson 07:00');

    tapDay('26');
    setClock('18:30');
    await reload([early, { ...evening, title: 'Lesson 17:45 new' }, cancelled]);

    expect(await screen.findByText('Lesson 17:45 new')).toBeDefined();
    expect(await saveMark()).toBe(early.id);
  });

  it('stays on the opened lesson when the next one begins', async () => {
    const next = classAt('20:00', '21:00');
    const reload = await open([evening, next]);

    setClock('20:05');
    await reload([evening, { ...next, title: 'Lesson 20:00 new' }]);

    expect(await screen.findByText('Lesson 20:00 new')).toBeDefined();
    expect(await saveMark()).toBe(evening.id);
  });

  it.each([
    ['several lessons', [early, evening]],
    ['one lesson', [evening]],
  ])('chooses nothing for an unknown linked lesson and %s', async (_, day) => {
    address.session = 'gone';
    await open(day);

    expectNothingChosen();
  });

  it('chooses nothing after the chosen lesson disappeared', async () => {
    const reload = await open([early, evening]);
    await tapLesson('Lesson 07:00');
    await reload([evening]);

    await screen.findByText(CHOOSE);
    await findButton('present');
    expect(screen.queryByText('Lesson 07:00')).toBeNull();
    expectNothingChosen();
  });

  it.each([
    ['disappears', [evening]],
    ['is cancelled', [{ ...early, status: 'cancelled' as const }, evening]],
  ])('keeps an unsaved mark when its lesson %s', async (_, next) => {
    const reload = await open([early, evening]);
    await tapLesson('Lesson 07:00');
    await tapButton('present');
    await reload(next);

    await expectBlockedDraft();
    expect(isMarkedPresent()).toBe(true);
    expect(screen.queryByText(CHOOSE)).toBeNull();
    await reload([early, evening]);
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'save' }).disabled
      ).toBe(false)
    );
    expect(isMarkedPresent()).toBe(true);
    await tapButton('save');
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(api.save.mock.lastCall?.[2][0].session_id).toBe(early.id);
  });

  async function expectBlockedDraft() {
    expect(await screen.findByText('schedule_changed_draft')).toBeDefined();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'save' }).disabled
    ).toBe(true);
    expect(isLocked()).toBe(true);
    await tapButton('save');
    expect(api.save).not.toHaveBeenCalled();
  }

  it.each([early, cancelled])(
    'keeps a day draft when a $status lesson appears',
    async (lesson) => {
      const reload = await open([]);
      await tapButton('present');
      await reload([lesson]);
      await expectBlockedDraft();
      expect(isMarkedPresent()).toBe(true);
      await tapButton('reset');
      await waitFor(() =>
        expect(screen.queryByText('schedule_changed_draft')).toBeNull()
      );
      expect(api.save).not.toHaveBeenCalled();
    }
  );

  it('preserves a day draft when a stale linked lesson reappears', async () => {
    address.session = early.id;
    const reload = await open([]);
    await tapButton('present');
    await reload([early]);
    await expectBlockedDraft();
    expect(isMarkedPresent()).toBe(true);
    await reload([]);
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'save' }).disabled
      ).toBe(false)
    );
    expect(isMarkedPresent()).toBe(true);
    await tapButton('save');
    await waitFor(() => expect(api.save).toHaveBeenCalledOnce());
    expect(api.save.mock.lastCall?.[2][0].session_id).toBeNull();
  });

  it('gives no advice to someone who may not mark attendance', async () => {
    setClock('12:00');
    await open([early, evening], { canUpdateAttendance: false });

    expect(isLocked()).toBe(true);
    expect(screen.queryByText(CHOOSE)).toBeNull();
  });
});
