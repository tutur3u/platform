// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickWeeklyScheduleFields } from './quick-weekly-schedule-fields';
import { createQuickWeeklyScheduleDraft } from './quick-weekly-schedule-utils';
import { ScheduleSetupDialog } from './schedule-setup-dialog';

const listSessions = vi.fn();
const createSession = vi.fn();

vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api')>()),
  createWorkspaceUserGroupSession: (...args: unknown[]) =>
    createSession(...args),
  listWorkspaceUserGroupSessions: (...args: unknown[]) => listSessions(...args),
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

const GROUP_ID = '00000000-0000-4000-8000-000000000101';
const WS_ID = '00000000-0000-4000-8000-000000000001';

async function openCreateForm() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ScheduleSetupDialog
        canChooseGroup={false}
        defaultGroupId={GROUP_ID}
        groups={[{ id: GROUP_ID, name: 'Math A1' }]}
        wsId={WS_ID}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'schedule_setup' }));
  await screen.findByText('schedule_setup_no_series');
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'days_of_week.tuesday' })
  );
}

function pickStartDate(current: RegExp, day: RegExp) {
  fireEvent.click(screen.getAllByRole('button', { name: current })[0]!);
  fireEvent.click(screen.getByRole('button', { name: day }));
}

function FieldsWithEndDate({ untilDate }: { untilDate: string }) {
  const [draft, setDraft] = useState(() => ({
    ...createQuickWeeklyScheduleDraft(),
    untilDate,
  }));
  return (
    <QuickWeeklyScheduleFields
      canChooseGroup={false}
      draft={draft}
      groupId={GROUP_ID}
      groups={[]}
      setDraft={setDraft}
      setGroupId={vi.fn()}
    />
  );
}

describe('ScheduleSetupDialog start date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 23 December in Ho Chi Minh City, still 22 December in UTC.
    vi.setSystemTime(new Date('2026-12-22T18:00:00.000Z'));
    listSessions.mockResolvedValue({ data: [], groups: [], tags: [] });
    createSession.mockResolvedValue({ data: [], message: 'success' });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['future', /December 29th, 2026/u, '2026-12-29'],
    ['past', /December 1st, 2026/u, '2026-12-01'],
  ])('creates the schedule from a %s start date', async (_, day, startDate) => {
    await openCreateForm();
    pickStartDate(/Selected Dec 23, 2026/u, day);

    fireEvent.click(
      screen.getByRole('button', { name: 'quick_weekly_review' })
    );
    expect(screen.getByText(startDate)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'quick_weekly_create' })
    );

    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(createSession.mock.calls[0]?.[1]).toMatchObject({
      startsAt: `${startDate}T12:00:00.000Z`,
      startTimezone: 'Asia/Ho_Chi_Minh',
    });
  });

  it('explains a start date after the end date until it is corrected', () => {
    render(<FieldsWithEndDate untilDate="2026-12-27" />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    pickStartDate(/Selected Dec 23, 2026/u, /December 29th, 2026/u);
    expect(screen.getByRole('alert')).toHaveTextContent('start_after_end');

    pickStartDate(/Selected Dec 29, 2026/u, /December 26th, 2026/u);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
