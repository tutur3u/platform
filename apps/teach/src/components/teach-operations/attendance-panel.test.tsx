import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { WorkspaceCourseListItem } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { AttendancePanel } from './attendance-panel';

const api = vi.hoisted(() => ({
  listWorkspaceCourseAttendance: vi.fn(),
  listWorkspaceCourseAttendanceMonth: vi.fn(),
  listWorkspaceCourseMembers: vi.fn(),
  listWorkspaceUserGroupSessions: vi.fn(),
  updateWorkspaceCourseAttendance: vi.fn(),
}));
const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('./attendance-schedule-panel', () => ({
  AttendanceSchedulePanel: () => null,
}));

const text = en.teachOperations;
const TODAY = 'Wednesday, December 23, 2026';
const NEXT = 'Friday, December 25, 2026';

const lesson = (day: string, title = 'Lesson', hour = '01') => ({
  endsAt: `${day}T${hour}:45:00Z`,
  id: `${title}-${day}`,
  startsAt: `${day}T${hour}:00:00Z`,
  startTimezone: 'Asia/Ho_Chi_Minh',
  status: 'scheduled',
  title,
});

function lessons(...days: string[]) {
  api.listWorkspaceUserGroupSessions.mockResolvedValue({
    data: days.map((day) => lesson(day)),
  });
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={en}
        timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
      >
        <AttendancePanel
          course={
            {
              ending_date: '2027-03-31',
              id: 'class-7',
              name: 'Class',
              starting_date: '2026-09-07',
            } as WorkspaceCourseListItem
          }
          wsId="center"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return client;
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>('button', { name });
const isPressed = (name: string | RegExp) =>
  button(name).getAttribute('aria-pressed') === 'true';
const openDay = () => api.listWorkspaceCourseAttendance.mock.lastCall?.[2];
const present = text.attendanceStatus.PRESENT;
const absent = text.attendanceStatus.ABSENT;

async function markPresent() {
  await waitFor(() => expect(isPressed(TODAY)).toBe(true));
  fireEvent.click(await screen.findByRole('button', { name: present }));
  expect(isPressed(present)).toBe(true);
}

function expectStillOnToday() {
  expect(isPressed(TODAY)).toBe(true);
  expect(isPressed(present)).toBe(true);
  expect(toast.warning).toHaveBeenLastCalledWith('1 unsaved changes');
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 9), toFake: ['Date'] });
  api.listWorkspaceCourseMembers.mockResolvedValue({
    data: [{ full_name: 'Alex Morgan', id: 'person' }],
  });
  api.listWorkspaceCourseAttendance.mockResolvedValue({ data: [] });
  api.listWorkspaceCourseAttendanceMonth.mockResolvedValue({ days: [] });
  lessons('2026-09-07', '2026-12-23', '2026-12-25');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('opening day', () => {
  it.each([
    ['today', ['2026-09-07', '2026-12-23', '2026-12-25'], '2026-12-23'],
    ['the next lesson', ['2026-09-07', '2026-12-25'], '2026-12-25'],
    ['the last lesson', ['2026-09-07', '2026-12-18'], '2026-12-18'],
  ])('is %s', async (_, days, expected) => {
    lessons(...days);
    renderPanel();

    await waitFor(() => expect(openDay()).toBe(expected));
    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(await screen.findByRole('button', { name: present })).toBeTruthy();
  });

  it('keeps a picked day when the lessons reload', async () => {
    const client = renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: NEXT }));
    expect(isPressed(NEXT)).toBe(true);

    lessons('2026-09-07', '2026-12-23');
    await act(() =>
      client.invalidateQueries({ queryKey: ['teach-course-sessions'] })
    );

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: NEXT })).toBeNull()
    );
    expect(openDay()).toBe('2026-12-25');
    expect(isPressed(TODAY)).toBe(false);
  });
});

describe('unsaved marks', () => {
  it.each([
    ['lesson list', NEXT],
    ['calendar', '25'],
  ])('keep the day when another is picked in the %s', async (_, day) => {
    renderPanel();
    await markPresent();

    fireEvent.click(button(day));

    expectStillOnToday();
  });

  it('stay when the open day is picked again or the lessons reload', async () => {
    const client = renderPanel();
    await markPresent();

    fireEvent.click(button('23'));
    lessons('2026-12-23', '2026-12-25', '2026-12-28');
    await act(() =>
      client.invalidateQueries({ queryKey: ['teach-course-sessions'] })
    );

    expect(isPressed(present)).toBe(true);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('keep the lesson when another one that day is picked', async () => {
    api.listWorkspaceUserGroupSessions.mockResolvedValue({
      data: [
        lesson('2026-12-23', 'Morning', '01'),
        lesson('2026-12-23', 'Evening', '11'),
      ],
    });
    renderPanel();
    await screen.findByRole('button', { name: /Morning/ });
    expect(screen.queryByRole('button', { name: present })).toBeNull();

    fireEvent.click(button(/Morning/));
    await markPresent();
    fireEvent.click(button(/Evening/));

    expectStillOnToday();
    expect(isPressed(/Morning/)).toBe(true);
    fireEvent.click(button(text.saveAttendance));
    await waitFor(() =>
      expect(api.updateWorkspaceCourseAttendance).toHaveBeenCalledWith(
        'center',
        'class-7',
        [expect.objectContaining({ session_id: 'Morning-2026-12-23' })]
      )
    );
  });

  it('allow another day after Reset', async () => {
    renderPanel();
    await markPresent();
    fireEvent.click(button(text.reset));

    fireEvent.click(button(NEXT));

    expect(isPressed(NEXT)).toBe(true);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('keep the day while a save runs and allow another after it', async () => {
    let finish = () => {};
    api.updateWorkspaceCourseAttendance.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    renderPanel();
    await markPresent();
    fireEvent.click(button(text.saveAttendance));
    await screen.findByRole('button', { name: text.saving });

    fireEvent.click(button(NEXT));
    expectStillOnToday();

    finish();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await screen.findByText('0 unsaved changes');
    fireEvent.click(button(NEXT));
    expect(isPressed(NEXT)).toBe(true);
    expect(api.updateWorkspaceCourseAttendance.mock.calls).toEqual([
      [
        'center',
        'class-7',
        [
          {
            date: '2026-12-23',
            notes: '',
            session_id: 'Lesson-2026-12-23',
            status: 'PRESENT',
            user_id: 'person',
          },
        ],
      ],
    ]);
  });

  it('keep a mark that was changed while the save was running', async () => {
    let finish = () => {};
    api.updateWorkspaceCourseAttendance.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    renderPanel();
    await markPresent();
    fireEvent.click(button(text.saveAttendance));
    await screen.findByRole('button', { name: text.saving });
    fireEvent.click(button(absent));

    finish();

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(isPressed(absent)).toBe(true);
    expect(screen.getByText('1 unsaved changes')).toBeTruthy();
  });

  it('stay after a failed save', async () => {
    api.updateWorkspaceCourseAttendance.mockRejectedValue(new Error('offline'));
    renderPanel();
    await markPresent();
    fireEvent.click(button(text.saveAttendance));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(text.attendanceSaveError)
    );

    fireEvent.click(button(NEXT));

    expectStillOnToday();
  });
});
