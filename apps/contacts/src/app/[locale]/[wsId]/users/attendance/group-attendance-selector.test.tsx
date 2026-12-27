import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const setSession = vi.hoisted(() => vi.fn());

const save = vi.hoisted(() => vi.fn());
const sessions = vi.hoisted(() => vi.fn());
const address = vi.hoisted(() => ({ date: '2026-12-19' }));

vi.mock('nuqs', async () => {
  const { useState } = await import('react');
  return {
    parseAsString: { withDefault: (value: string) => value },
    useQueryState: (key: string, initial?: string) => {
      const state = useState(key === 'date' ? address.date || null : initial);
      if (key === 'date') return [state[0] ?? initial, state[1]];
      return initial === undefined ? [null, setSession] : state;
    },
  };
});
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('next/link', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/lib/mounted-api', () => ({
  mountedFetch: async () => ({ json: async () => ({ data: {} }), ok: true }),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getWorkspaceUserGroupAttendanceShowManagers: async () => false,
  listWorkspaceUserGroupAttendance: async () => [],
  listWorkspaceUserGroupAttendanceMembers: async () => ({
    data: [{ id: 'student', full_name: 'Student' }],
  }),
  listWorkspaceUserGroupSessions: sessions,
  saveWorkspaceUserGroupAttendance: save,
}));
vi.mock('@tuturuuu/internal-api/user-groups', () => ({
  getNextWorkspaceUserGroupsPageParam: () => undefined,
  listWorkspaceUserGroups: async () => ({
    count: 2,
    data: [
      { id: 'a', name: 'Class A' },
      { id: 'b', name: 'Class B' },
    ],
  }),
}));
vi.mock('@tuturuuu/ui/popover', () => {
  const Part = ({ children }: { children?: ReactNode }) => children;
  return { Popover: Part, PopoverContent: Part, PopoverTrigger: Part };
});
vi.mock('@tuturuuu/ui/command', () => {
  const Part = ({ children }: { children?: ReactNode }) => children;
  return {
    Command: Part,
    CommandEmpty: Part,
    CommandGroup: Part,
    CommandInput: () => null,
    CommandItem: ({
      children,
      onSelect,
    }: {
      children: ReactNode;
      onSelect: () => void;
    }) => (
      <button type="button" data-testid="class" onClick={onSelect}>
        {children}
      </button>
    ),
    CommandList: Part,
  };
});
import GroupAttendanceSelector from './group-attendance-selector';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'));
  address.date = '2026-12-19';
  save.mockReset().mockResolvedValue(undefined);
  setSession.mockClear();
  sessions.mockReset().mockResolvedValue({ data: [] });
});
afterEach(() => {
  vi.useRealTimers();
});

function openSelector() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = () => (
    <QueryClientProvider client={client}>
      <GroupAttendanceSelector
        canUpdateAttendance
        hasManageUsers
        workspaceTimezone="America/New_York"
        wsId="ws-a"
      />
    </QueryClientProvider>
  );
  const view = render(page());
  return () => view.rerender(page());
}

it('drops the chosen lesson only when another class is opened', async () => {
  openSelector();
  await screen.findByRole('button', { name: 'present' });
  expect(sessions).toHaveBeenCalledWith(
    'ws-a',
    expect.objectContaining({ groupId: 'a' })
  );
  const [first, second] = screen.getAllByTestId('class');

  fireEvent.click(first!);
  expect(setSession).not.toHaveBeenCalled();

  fireEvent.click(second!);
  expect(setSession).toHaveBeenCalledExactlyOnceWith(null);
  await screen.findByRole('button', { name: 'present' });
  expect(sessions).toHaveBeenCalledWith(
    'ws-a',
    expect.objectContaining({ groupId: 'b' })
  );
});

function cancelledLesson(day: string) {
  return {
    id: 'cancelled',
    title: 'Past lesson',
    tags: [],
    groupId: 'a',
    startsAt: `${day}T14:00:00Z`,
    endsAt: `${day}T15:00:00Z`,
    startTimezone: 'America/New_York',
    endTimezone: 'America/New_York',
    status: 'cancelled',
  };
}

it('opens a past cancelled-only day as history on the first selector read', async () => {
  sessions.mockImplementation(async (_, options) => ({
    data: options.includeCancelled ? [cancelledLesson(address.date)] : [],
  }));
  openSelector();
  await screen.findByText('cancelled_lesson_locked');
  expect(sessions).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'present' }).disabled
  ).toBe(true);
  expect(
    screen.getByLabelText<HTMLTextAreaElement>('notes_placeholder').disabled
  ).toBe(true);
});

it('retries a failed selector read before allowing a verified empty day', async () => {
  sessions.mockRejectedValueOnce(new Error('offline'));
  openSelector();
  await screen.findByText('ws-user-group-attendance.sessions_load_error');
  expect(screen.queryByRole('button', { name: 'present' })).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: 'ws-user-group-attendance.retry' })
  );
  const present = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'present',
  });
  expect(present.disabled).toBe(false);
});

it('reads a deep-linked month separately and keeps a failed read locked until retry', async () => {
  address.date = '2026-09-19';
  sessions
    .mockResolvedValueOnce({ data: [] })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: [cancelledLesson(address.date)] });
  openSelector();
  await screen.findByText('sessions_load_error');
  const present = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'present',
  });
  expect(present.disabled).toBe(true);
  expect(sessions).toHaveBeenNthCalledWith(2, 'ws-a', {
    groupId: 'a',
    from: new Date(2026, 8, -6).toISOString(),
    to: new Date(2026, 9, 8).toISOString(),
    includeCancelled: true,
  });
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  await screen.findByText('cancelled_lesson_locked');
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'present' }).disabled
  ).toBe(true);
});

it('uses the workspace day to open the running lesson near midnight', async () => {
  vi.setSystemTime(new Date('2026-12-20T01:30:00Z'));
  address.date = '';
  const early = {
    ...cancelledLesson('2026-12-19'),
    id: 'early',
    status: 'scheduled',
  };
  sessions.mockResolvedValue({
    data: [
      early,
      {
        ...early,
        id: 'running',
        title: 'Evening lesson',
        startsAt: '2026-12-20T01:00:00Z',
        endsAt: '2026-12-20T02:00:00Z',
      },
    ],
  });
  openSelector();
  await screen.findByText('Evening lesson');
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'present' })
        .disabled
    ).toBe(false)
  );
});

it('keeps an unlinked day draft in its original month across a selector rerender', async () => {
  address.date = '';
  vi.setSystemTime(new Date('2026-12-30T17:00:00Z'));
  const rerender = openSelector();
  const present = await screen.findByRole('button', { name: 'present' });
  fireEvent.click(present);
  await screen.findByRole('button', { name: 'save' });

  vi.setSystemTime(new Date('2027-01-02T17:00:00Z'));
  rerender();
  expect(
    screen.getByRole('button', { name: 'present' }).getAttribute('aria-pressed')
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('ws-a', 'a', [
      expect.objectContaining({
        user_id: 'student',
        date: '2026-12-30',
        status: 'PRESENT',
        session_id: null,
      }),
    ])
  );
});
