import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import UserMonthAttendance from './user-month-attendance';

const mocks = vi.hoisted(() => ({ dialog: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/hooks/useSearchParams', () => ({
  default: () => new URLSearchParams('month=2026-11'),
}));
vi.mock('../hooks/use-user-status-labels', () => ({
  useUserStatusLabels: () => ({}),
}));
vi.mock('./attendance-dialogue', () => ({
  AttendanceDialog: (props: {
    groupIds?: string[];
    marks: { session_id?: string | null; status: string }[];
  }) => {
    mocks.dialog(
      props.marks.map(({ session_id, status }) => [session_id ?? null, status]),
      props.groupIds
    );
    return null;
  },
}));

const record = (
  day: number,
  status: string,
  session_id: string | null = null,
  groupId = 'group-1'
) => ({
  date: `2026-11-${day}`,
  groups: { id: groupId, name: `Class ${groupId}` },
  session_id,
  status,
});

function renderMonth(attendance: unknown[], groupIds?: string[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ attendance }))
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <UserMonthAttendance
        wsId="ws-1"
        user={{ display_name: 'Student', href: '/user-1', id: 'user-1' }}
        defaultIncludedGroups={groupIds}
      />
    </QueryClientProvider>
  );
}
const statuses = [
  record(10, 'PRESENT'),
  record(11, 'ABSENT'),
  record(12, 'LATE'),
  record(13, 'LATE'),
];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const total = (summary: string) => (_: string, element: Element | null) =>
  element?.textContent?.replace(/\s+/g, ' ').trim() === summary;
const day = (name: string) => screen.getByRole('button', { name });

it('counts late days beside present and absent ones', async () => {
  renderMonth(statuses);
  expect((await screen.findAllByText(total('1 + 1 + 2 = 4'))).length).not.toBe(
    0
  );
});

it('gives a late day its own colour', async () => {
  renderMonth(statuses);
  await screen.findAllByText(total('1 + 1 + 2 = 4'));

  expect(day('12').className).toContain('text-dynamic-yellow');
  for (const name of ['10', '11', '14']) {
    expect(day(name).className).not.toContain('yellow');
  }
});

it.each([
  ['12', [[null, 'LATE']]],
  ['11', [[null, 'ABSENT']]],
  ['14', []],
])("opens day %s with that day's marks", async (name, marks) => {
  renderMonth(statuses);
  await screen.findAllByText(total('1 + 1 + 2 = 4'));

  fireEvent.click(day(name));

  expect(mocks.dialog).toHaveBeenLastCalledWith(marks, undefined);
});

it('counts a lesson once but gives the dialog both of its marks', async () => {
  renderMonth([
    record(10, 'ABSENT', 'lesson-1'),
    { ...record(10, 'PRESENT'), superseded: true },
    record(10, 'PRESENT', null, 'group-2'),
  ]);
  await screen.findAllByText(total('1 + 1 + 0 = 2'));

  fireEvent.click(day('10'));

  expect(mocks.dialog).toHaveBeenLastCalledWith(
    [
      ['lesson-1', 'ABSENT'],
      [null, 'PRESENT'],
      [null, 'PRESENT'],
    ],
    undefined
  );
});

it("keeps to the page's own class", async () => {
  renderMonth(
    [record(10, 'ABSENT'), record(10, 'PRESENT', null, 'group-2')],
    ['group-1']
  );
  await screen.findAllByText(total('0 + 1 + 0 = 1'));

  fireEvent.click(day('10'));

  expect(mocks.dialog).toHaveBeenLastCalledWith(
    [[null, 'ABSENT']],
    ['group-1']
  );
});

it('does not open a day before its marks have loaded', () => {
  renderMonth(statuses);
  fireEvent.click(day('10'));
  expect(mocks.dialog).not.toHaveBeenCalled();
});
