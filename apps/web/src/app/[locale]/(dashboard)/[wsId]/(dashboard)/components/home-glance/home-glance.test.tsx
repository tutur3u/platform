// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import vietnamese from '../../../../../../../../messages/vi.json';
import type { ArtifactRow } from '../mira-artifact-data';
import HomeGlance from './home-glance';

const mocks = vi.hoisted(() => ({ load: vi.fn(), complete: vi.fn() }));
vi.mock('../mira-artifact-data', () => ({ loadArtifactRows: mocks.load }));
vi.mock('../use-mira-task-completion', () => ({
  useMiraTaskCompletion: () => ({
    complete: mocks.complete,
    pendingIds: new Set<string>(),
  }),
}));
vi.mock('../mira-recent-chats', () => ({
  MiraRecentChats: () => <p>Recent chats</p>,
}));

const at = (hour: number, minute = 0, day = 23) =>
  new Date(2026, 11, day, hour, minute).toISOString();
const events: ArtifactRow[] = [
  { id: 'a', title: 'Check-in', date: at(9), endDate: at(9, 15) },
  {
    id: 'b',
    title: 'Design review',
    date: at(10, 30),
    endDate: at(11, 30),
    joinUrl: 'https://meet.google.com/abc',
    detail: 'https://meet.google.com/abc',
  },
  {
    id: 'c',
    title: 'Call',
    date: at(16),
    endDate: at(17, 30),
    joinUrl: 'https://meet.google.com/xyz',
  },
];
const task = (id: string, date?: string): ArtifactRow => ({
  id,
  title: `Task ${id}`,
  date,
  detail: 'Team · Board',
  taskWorkspaceId: 'team',
  taskBoardId: 'board',
  path: `/team/boards/board?task=${id}`,
});

function show(
  rows: Partial<Record<string, ArtifactRow[] | Error>>,
  locale: 'en' | 'vi' = 'en'
) {
  mocks.load.mockImplementation(async (kind: string) => {
    const value = rows[kind] ?? [];
    if (value instanceof Error) throw value;
    return value;
  });
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vietnamese}
      timeZone="UTC"
    >
      <QueryClientProvider client={new QueryClient()}>
        <HomeGlance wsId="ws" onOpenChat={() => {}} />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}
const refusal = (status: number) =>
  new InternalApiError('refused', status) as Error;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 10, 18) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Home at a glance', () => {
  it('shows the day with the time between what started and what has not', async () => {
    show({ calendar: events });
    await screen.findByText('Design review');
    const agenda = screen.getByRole('region', { name: "Today's agenda" });
    expect(
      within(agenda)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual([
      expect.stringMatching(/^09:00Check-in15 minutes/),
      'Now 10:18',
      expect.stringMatching(/^10:30Design reviewin 12 minutesJoin$/),
      expect.stringMatching(/^16:00Call1 hour 30 minutes$/),
    ]);
  });

  it('offers Join for the next event only, in a page of its own', async () => {
    show({ calendar: events });
    const join = await screen.findByRole('link', { name: /^Join/ });
    expect(join).toHaveAccessibleName('Join Design review');
    expect(join).toHaveAttribute('href', 'https://meet.google.com/abc');
    expect(join).toHaveAttribute('target', '_blank');
  });

  it('lists seven tasks at most and says when each is due', async () => {
    const tasks = Array.from({ length: 9 }, (_, n) => task(String(n), at(18)));
    tasks[0] = task('late', at(9, 0, 21));
    show({ tasks });
    expect(await screen.findByText('2 days late')).toBeVisible();
    expect(screen.getAllByRole('checkbox')).toHaveLength(7);
    expect(screen.getAllByText('Today')).toHaveLength(6);
  });

  it('completes a task from its box', async () => {
    const row = task('1', at(18));
    show({ tasks: [row] });
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(mocks.complete).toHaveBeenCalledExactlyOnceWith(row);
  });

  it('says so when a day is empty', async () => {
    show({});
    expect(
      await screen.findByText('Nothing on your calendar today.')
    ).toBeVisible();
    expect(await screen.findByText('No open tasks.')).toBeVisible();
    expect(screen.queryByText('Now')).toBeNull();
  });

  it('names a missing permission without asking again', async () => {
    show({ calendar: refusal(403) });
    expect(
      await screen.findByText(
        "You don't have access to this workspace's calendar."
      )
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(
      mocks.load.mock.calls.filter(([kind]) => kind === 'calendar')
    ).toHaveLength(1);
  });

  it('lets a person try again after another failure', async () => {
    show({ tasks: refusal(404) });
    const again = await screen.findByRole('button', { name: 'Try again' });
    mocks.load.mockResolvedValue([task('1')]);
    fireEvent.click(again);
    expect(await screen.findByText('Task 1')).toBeVisible();
  });

  it('speaks Vietnamese', async () => {
    show({ calendar: events, tasks: [task('1', at(9, 0, 21))] }, 'vi');
    expect(await screen.findByText('Trễ 2 ngày')).toBeVisible();
    expect(
      await screen.findByRole('link', { name: 'Tham gia Design review' })
    ).toBeVisible();
    expect(screen.getByRole('region', { name: 'Lịch hôm nay' })).toBeVisible();
  });
});
