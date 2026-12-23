import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GroupAttendanceClient from './group-attendance-client';

const api = vi.hoisted(() => ({
  members: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  sessions: vi.fn(),
}));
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
    useQueryState: (_key: string, initial: string) => useState(initial),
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

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const tapDay = (day: string) => fireEvent.click(screen.getByText(day));
const tapLesson = (title: string) => fireEvent.click(screen.getByText(title));
const tapButton = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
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
  tapLesson('Morning lesson');
  await screen.findByRole('button', { name: 'present' });
  await settle();
  tapButton('present');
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
  tapButton('save');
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
  await settle();
}

describe('GroupAttendanceClient unsaved marks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.read.mockReset().mockResolvedValue([]);
    api.save.mockReset().mockResolvedValue(undefined);
    api.sessions.mockReset().mockResolvedValue({ data: [] });
  });

  it.each([
    ['day', () => tapDay('18')],
    ['lesson', () => tapLesson('Evening lesson')],
  ])('stays when another %s is tapped', async (_target, tap) => {
    await openWithUnsavedMark();

    tap();
    await settle();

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
    await settle();
    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(WARNING);
    expectMarkKept();

    await act(async () => finishSave());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await settle();
    tapDay('18');

    expect(await screen.findByText('18/10/2026')).toBeDefined();
    expect(toast.warning).toHaveBeenCalledOnce();
  });

  it('keeps the marks and still refuses to switch after a failed save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.save.mockRejectedValueOnce(new Error('offline'));
    await openWithUnsavedMark();
    tapButton('save');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await settle();

    tapDay('18');
    tapLesson('Evening lesson');
    await settle();

    expect(toast.warning).toHaveBeenCalledTimes(2);
    expectMarkKept();
    await expectSavedToMorningLesson();
  });

  it('switches lesson and day after a reset', async () => {
    await openWithUnsavedMark();
    tapButton('reset');
    await settle();

    tapLesson('Evening lesson');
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
    tapLesson('Morning lesson');
    await settle();

    expect(toast.warning).not.toHaveBeenCalled();
    expectMarkKept();
    await expectSavedToMorningLesson();
  });

  it('keeps the mark when only the month shown changes', async () => {
    const client = await openWithUnsavedMark();

    showNextMonth();
    // The list for the new month does not contain the marked lesson.
    await act(async () => {
      await client.refetchQueries({
        queryKey: ['workspace-user-group-sessions'],
        type: 'active',
      });
    });
    await settle();

    expect(api.sessions).toHaveBeenCalled();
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
        initialMembers={[
          { full_name: 'Student', id: 'student', phone: '0900000123' },
        ]}
        initialSessions={[lesson('morning', 'Morning lesson', '02')]}
        initialShowManagers={false}
        wsId="workspace"
      />
    </QueryClientProvider>
  );
  tapLesson('Morning lesson');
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
