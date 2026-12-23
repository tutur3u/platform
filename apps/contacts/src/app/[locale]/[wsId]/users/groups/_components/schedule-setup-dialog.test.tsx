// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import { attendanceSessionsQueryKey } from '@tuturuuu/users-ui/components/group-attendance-utils';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleSetupDialog } from './schedule-setup-dialog';

const listSessions = vi.fn();
const listGroups = vi.fn();
const createSession = vi.fn();
const updateSession = vi.fn();
const toastSaved = vi.fn();

vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api')>()),
  listAllWorkspaceUserGroups: (...args: unknown[]) => listGroups(...args),
  createWorkspaceUserGroupSession: (...args: unknown[]) =>
    createSession(...args),
  listWorkspaceUserGroupSessions: (...args: unknown[]) => listSessions(...args),
  updateWorkspaceUserGroupSession: (...args: unknown[]) =>
    updateSession(...args),
}));

const labels: Record<string, string> = {
  cancel: 'Cancel',
  'days_of_week.friday': 'Friday',
  'days_of_week.monday': 'Monday',
  'days_of_week.saturday': 'Saturday',
  'days_of_week.sunday': 'Sunday',
  'days_of_week.thursday': 'Thursday',
  'days_of_week.tuesday': 'Tuesday',
  'days_of_week.wednesday': 'Wednesday',
  frequency_apply_update: 'Apply schedule update',
  frequency_review_changes: 'Review changes',
  group: 'Group',
  quick_weekly_back: 'Back to edit',
  quick_weekly_create: 'Create schedule',
  quick_weekly_review: 'Preview schedule',
  repeat_forever: 'Repeat forever',
  schedule_create_success: 'Created {count} recurring timeframes.',
  schedule_setup: 'Manage schedule',
  schedule_setup_choose_action: 'What do you want to do?',
  schedule_setup_create_description: 'Create another recurring plan.',
  schedule_setup_create_title: 'Create recurring schedule',
  schedule_setup_no_series: 'No recurring schedule yet.',
  schedule_setup_step_details: '1. Schedule details',
  schedule_setup_step_review: '2. Review',
  schedule_setup_update_description: 'Change future dates only.',
  schedule_setup_update_title: 'Update upcoming schedule',
  timeframe_end: 'Ends at',
  timeframe_start: 'Starts at',
  weekday_short: '',
};

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    (labels[key] ?? key).replace('{count}', String(values?.count ?? '')),
}));

vi.mock('@tuturuuu/ui/date-time-picker', () => ({
  DateTimePicker: ({ date }: { date?: Date }) => (
    <div data-testid="date-time-picker">{date?.toISOString()}</div>
  ),
}));

vi.mock('./use-session-saved-toast', () => ({
  useSessionSavedToast: () => toastSaved,
}));

vi.mock('./session-timezone-combobox', () => ({
  SessionTimezoneCombobox: ({ value }: { value: string }) => (
    <div data-testid="timezone-combobox">{value}</div>
  ),
}));

function session(id: string, date: string): WorkspaceUserGroupSession {
  return {
    description: null,
    descriptionJson: null,
    endTimezone: 'Asia/Ho_Chi_Minh',
    endsAt: dayjs(`${date}T13:00:00.000Z`).toISOString(),
    files: [],
    groupId: '00000000-0000-4000-8000-000000000101',
    groupName: 'Math A1',
    id,
    recurrence: {
      daysOfWeek: [1, 3, 6],
      intervalWeeks: 1,
      startDate: '2026-08-17',
      untilDate: '2026-08-23',
    },
    recurrenceInstanceDate: date,
    seriesId: '00000000-0000-4000-8000-000000000201',
    source: 'admin',
    startTimezone: 'Asia/Ho_Chi_Minh',
    startsAt: dayjs(`${date}T12:00:00.000Z`).toISOString(),
    status: 'scheduled',
    tags: [],
    title: 'Math A1',
  };
}

function renderDialog(chooseGroup = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ScheduleSetupDialog
        canChooseGroup={chooseGroup}
        defaultGroupId="00000000-0000-4000-8000-000000000101"
        groups={[
          { id: '00000000-0000-4000-8000-000000000101', name: 'Math A1' },
        ]}
        wsId="00000000-0000-4000-8000-000000000001"
      />
    </QueryClientProvider>
  );
  return client;
}

describe('ScheduleSetupDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listGroups.mockResolvedValue([
      { id: '00000000-0000-4000-8000-000000000101', name: 'Math A1' },
      { id: '00000000-0000-4000-8000-000000000102', name: 'Physics B2' },
    ]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-08-15T02:00:00.000Z'));
    updateSession.mockResolvedValue({ data: [], message: 'success' });
    createSession.mockResolvedValue({ data: [], message: 'success' });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads group choices independently and switches the schedule query', async () => {
    listSessions.mockResolvedValue({ data: [], groups: [], tags: [] });
    renderDialog(true);
    fireEvent.click(screen.getByRole('button', { name: 'Manage schedule' }));
    await screen.findByRole('option', { name: 'Physics B2' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Group' }), {
      target: { value: '00000000-0000-4000-8000-000000000102' },
    });
    await waitFor(() =>
      expect(listSessions).toHaveBeenLastCalledWith(
        '00000000-0000-4000-8000-000000000001',
        expect.objectContaining({
          groupId: '00000000-0000-4000-8000-000000000102',
        })
      )
    );
    expect(screen.getByRole('combobox', { name: 'Group' })).toHaveValue(
      '00000000-0000-4000-8000-000000000102'
    );
  });

  it('exposes group loading failures and retries instead of an empty dropdown', async () => {
    listGroups.mockRejectedValueOnce(new Error('offline'));
    listSessions.mockResolvedValue({ data: [], groups: [], tags: [] });
    renderDialog(true);
    fireEvent.click(screen.getByRole('button', { name: 'Manage schedule' }));
    const retry = await screen.findByRole('button', {
      name: 'schedule_setup_retry',
    });
    fireEvent.click(retry);
    await screen.findByRole('option', { name: 'Physics B2' });
  });

  it('explains that a nonmatching search preserves the selected group', async () => {
    listSessions.mockResolvedValue({ data: [], groups: [], tags: [] });
    renderDialog(true);
    fireEvent.click(screen.getByRole('button', { name: 'Manage schedule' }));
    await screen.findByRole('option', { name: 'Physics B2' });
    fireEvent.change(
      screen.getByRole('textbox', { name: 'schedule_group_search' }),
      { target: { value: 'unmatched' } }
    );
    expect(
      screen.getByText('schedule_groups_no_matches_selected')
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Group' })).toHaveValue(
      '00000000-0000-4000-8000-000000000101'
    );
    expect(
      screen.queryByRole('option', { name: 'Physics B2' })
    ).not.toBeInTheDocument();
  });

  it('retries only the schedule when the group is fixed', async () => {
    listSessions.mockRejectedValueOnce(new Error('offline'));
    listSessions.mockResolvedValue({ data: [], groups: [], tags: [] });
    listGroups.mockRejectedValue(new Error('group access denied'));
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Manage schedule' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'schedule_setup_retry' })
    );
    expect(
      await screen.findByText('No recurring schedule yet.')
    ).toBeInTheDocument();
    expect(listGroups).not.toHaveBeenCalled();
  });

  it('shows an empty group state and blocks scheduling when no groups exist', async () => {
    listGroups.mockResolvedValue([]);
    listSessions.mockResolvedValue({ data: [], groups: [], tags: [] });
    renderDialog(true);
    fireEvent.click(screen.getByRole('button', { name: 'Manage schedule' }));
    expect(
      await screen.findByText('schedule_groups_empty')
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Group' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Preview schedule' })
    ).toBeDisabled();
  });

  it('creates distinct Saturday and Sunday timeframes that repeat forever', async () => {
    for (const day of ['2027-01-02', '2026-12-27']) {
      createSession.mockResolvedValueOnce({
        cancelledBefore: [day],
        data: [],
        message: 'success',
      });
    }
    listSessions.mockResolvedValue({ data: [], groups: [], tags: [] });
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Manage schedule' }));
    expect(
      await screen.findByText('No recurring schedule yet.')
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveClass('w-[calc(100vw-1rem)]');
    expect(
      screen.getByRole('button', { name: /Update upcoming schedule/u })
    ).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Saturday' }));
    fireEvent.click(screen.getByRole('button', { name: 'add_timeframe' }));
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Sunday' })[1]!);
    const startInputs = screen.getAllByLabelText('Starts at');
    const endInputs = screen.getAllByLabelText('Ends at');
    fireEvent.change(startInputs[1]!, { target: { value: '08:00' } });
    fireEvent.change(endInputs[1]!, { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: /Repeat forever/u }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview schedule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create schedule' }));

    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(2));
    expect(createSession.mock.calls.map((call) => call[1])).toEqual([
      expect.objectContaining({
        recurrence: { daysOfWeek: [6], intervalWeeks: 1, untilDate: null },
      }),
      expect.objectContaining({
        recurrence: { daysOfWeek: [0], intervalWeeks: 1, untilDate: null },
      }),
    ]);
    // One message for both, with every day that was cancelled before.
    await waitFor(() =>
      expect(toastSaved).toHaveBeenCalledExactlyOnceWith(
        'Created 2 recurring timeframes.',
        { cancelledBefore: ['2026-12-27', '2027-01-02'], message: 'success' }
      )
    );
  });

  it('defaults to updating an existing series and reviews every future change', async () => {
    listSessions.mockResolvedValue({
      data: [
        session('monday', '2026-08-17'),
        session('wednesday', '2026-08-19'),
        session('saturday', '2026-08-22'),
      ],
      groups: [],
      tags: [],
    });
    const client = renderDialog();
    const attendanceQueryKey = attendanceSessionsQueryKey(
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000101',
      {
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-09-01T00:00:00.000Z',
      }
    );
    client.setQueryData(attendanceQueryKey, [
      session('stale-attendance-session', '2026-08-20'),
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Manage schedule' }));
    await screen.findByRole('checkbox', { name: 'Monday' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Monday' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wednesday' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sunday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));

    expect(screen.getByText('Mon, Aug 17, 19:00')).toBeInTheDocument();
    expect(screen.getByText('Wed, Aug 19, 19:00')).toBeInTheDocument();
    expect(screen.getByText('Sun, Aug 23, 19:00')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Apply schedule update' })
    );
    await waitFor(() =>
      expect(updateSession).toHaveBeenCalledWith(
        '00000000-0000-4000-8000-000000000001',
        'monday',
        {
          recurrence: {
            daysOfWeek: [0, 6],
            intervalWeeks: 1,
            untilDate: '2026-08-23',
          },
          scope: 'future',
        }
      )
    );
    await waitFor(() =>
      expect(client.getQueryState(attendanceQueryKey)?.isInvalidated).toBe(true)
    );
  });
});
