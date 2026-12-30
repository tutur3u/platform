// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RELEASE_ATTEMPT_OUTCOMES,
  RELEASE_CHANNELS,
  RELEASE_PLATFORMS,
  RELEASE_SCHEDULE_REASONS,
  RELEASE_SCHEDULE_SOURCES,
  RELEASE_SCHEDULE_STATUSES,
  type ReleaseScheduleRow,
  type ReleaseSchedules as Schedules,
} from '@tuturuuu/internal-api/infrastructure';
import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import vi_ from '../../../../../../../messages/vi.json';

const read = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/infrastructure', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/internal-api/infrastructure')
  >()),
  getReleaseSchedules: read,
}));

import { ReleaseSchedules } from './release-schedules';
import { rhythmOf } from './schedule-model';

const NOW = Date.parse('2026-12-29T07:35:00Z');
const base: ReleaseScheduleRow = {
  id: 'npm',
  app: 'npm packages',
  channel: 'npm',
  platform: null,
  status: 'on_schedule',
  reasons: [],
  cron: '15 * * * *',
  nextAt: Date.parse('2026-12-29T08:15:00Z'),
  last: {
    at: Date.parse('2026-12-29T07:20:00Z'),
    outcome: 'succeeded',
    url: 'https://github.com/tutur3u/platform/actions/runs/1',
  },
  holdUntil: null,
  timerStartedAt: null,
  live: null,
  packages: [{ name: 'tuturuuu', version: '0.37.0' }],
  evidenceUrl: null,
  checkedAt: NOW,
  stale: false,
};
const stable: ReleaseScheduleRow = {
  ...base,
  id: 'desktop',
  app: 'Tuturuuu Desktop',
  channel: 'stable',
  platform: 'macos-arm64',
  status: 'by_hand',
  reasons: ['not_live_yet'],
  cron: null,
  nextAt: null,
  live: { version: '1.0.0', sha: null, publishedAt: null, checkedAt: NOW },
  packages: [],
  stale: true,
};
const ok = { state: 'ok', checkedAt: NOW } as const;
const answer = (rows: ReleaseScheduleRow[]): Schedules => ({
  generatedAt: NOW,
  sources: {
    github: ok,
    coordinator: { state: 'unavailable', checkedAt: null },
    deployments: ok,
    versions: ok,
  },
  rows,
});

const open = (locale: 'en' | 'vi' = 'en', searchParams = '') =>
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vi_}
      timeZone="UTC"
    >
      <NuqsTestingAdapter searchParams={searchParams}>
        <QueryClientProvider client={new QueryClient()}>
          <ReleaseSchedules />
        </QueryClientProvider>
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );

describe('scheduled releases view', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    read.mockResolvedValue(answer([base, stable]));
  });

  it('shows Vietnam time, the job result and what people can get', async () => {
    open();
    const list = await screen.findByRole('list', {
      name: 'Scheduled releases',
    });
    const [npm, desktop] = within(list)
      .getAllByRole('listitem')
      .map((item) => within(item));
    expect(npm?.getByText('Today 15:15')).toBeInTheDocument();
    expect(npm?.getByText('Every hour at :15')).toBeInTheDocument();
    expect(npm?.getByText('Job succeeded')).toBeInTheDocument();
    expect(npm?.getByText('tuturuuu 0.37.0')).toBeInTheDocument();
    expect(desktop?.getByText('1.0.0')).toBeInTheDocument();
    expect(desktop?.getByText('Released by hand')).toBeInTheDocument();
    expect(
      desktop?.getByText('The last job did not change what people can get')
    ).toBeInTheDocument();
    expect(
      desktop?.getByText('Old data, last read: Today 14:35')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Release coordinator: could not be read')
    ).toBeInTheDocument();
  });

  it('reads in Vietnamese', async () => {
    open('vi');
    expect(await screen.findByText('Hôm nay 15:15')).toBeInTheDocument();
    expect(screen.getAllByText('Phát hành thủ công').length).toBeGreaterThan(0);
  });

  it('says until when a release is held and what was not read', async () => {
    read.mockResolvedValue(
      answer([
        {
          ...base,
          status: 'blocked',
          reasons: ['on_hold'],
          holdUntil: Date.parse('2026-12-29T13:30:00Z'),
          last: { at: NOW, outcome: 'nothing', url: null },
        },
        {
          ...stable,
          status: 'unknown',
          reasons: ['github_unread'],
          last: null,
        },
      ])
    );
    open();
    expect(
      await screen.findByText('At least until Today 20:30')
    ).toBeInTheDocument();
    expect(screen.getByText('Job ran, released nothing')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The timers and runs from GitHub could not be read, or are too old'
      )
    ).toBeInTheDocument();
  });

  it('filters from the address and says when nothing matches', async () => {
    const first = open('en', '?release_channel=stable');
    expect(await screen.findByText('1.0.0')).toBeInTheDocument();
    expect(screen.queryByText('tuturuuu 0.37.0')).toBeNull();
    first.unmount();
    open('en', '?release_status=failed');
    expect(
      await screen.findByText('No releases match these filters')
    ).toBeInTheDocument();
  });

  it('shows an empty list and a failed read as such', async () => {
    read.mockResolvedValue(answer([]));
    const first = open();
    expect(await screen.findByText('No release schedules')).toBeInTheDocument();
    first.unmount();
    read.mockRejectedValue(new Error('down'));
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Scheduled releases could not be loaded.'
    );
  });

  it('has words in both languages for everything the address can answer', () => {
    for (const { deployments } of [en, vi_]) {
      const words = deployments.schedules;
      const all: [object, readonly string[]][] = [
        [words.channels, RELEASE_CHANNELS],
        [words.platforms, RELEASE_PLATFORMS],
        [words.statuses, RELEASE_SCHEDULE_STATUSES],
        [words.reasons, RELEASE_SCHEDULE_REASONS],
        [words.outcomes, RELEASE_ATTEMPT_OUTCOMES],
        [words.sources, RELEASE_SCHEDULE_SOURCES],
      ];
      for (const [messages, keys] of all)
        expect(Object.keys(messages).sort()).toEqual([...keys].sort());
    }
  });

  it('puts timers into words', () => {
    expect(rhythmOf('5 * * * *')).toEqual({ kind: 'hourly', minute: '05' });
    expect(rhythmOf('30 */4 * * *')).toEqual({ kind: 'every_hours', hours: 4 });
    expect(rhythmOf('30 2,6,10,14,18,22 * * *')).toEqual({
      kind: 'per_day',
      count: 6,
    });
    expect(rhythmOf('0,20,40 * * * *')).toEqual({
      kind: 'every_minutes',
      minutes: 20,
    });
    expect(rhythmOf('0,10,40 * * * *').kind).toBe('custom');
    expect(rhythmOf('0 0 * * *')).toEqual({ kind: 'daily' });
    expect(rhythmOf('0 0 * * 1').kind).toBe('custom');
  });
});
