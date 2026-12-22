// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import viMessages from '../../../../../../../../messages/vi.json';
import { DailyActivityChart } from './daily-activity-chart';

// jsdom has no layout, so the real chart draws neither its axis nor its
// tooltip. These stand-ins print the axis dates and the tooltip title.
vi.mock('recharts', () => ({
  Area: () => null,
  AreaChart: ({
    children,
    data,
  }: {
    children: ReactNode;
    data: Array<{ date: string; formattedDate: string }>;
  }) => (
    <div>
      {data.map((day) => (
        <span data-testid="axis-date" key={day.date}>
          {day.formattedDate}
        </span>
      ))}
      {children}
    </div>
  ),
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));
vi.mock('@tuturuuu/ui/chart', () => ({
  ChartContainer: ({ children }: { children: ReactNode }) => children,
  ChartTooltip: ({ content }: { content: ReactNode }) => content,
  ChartTooltipContent: ({
    labelFormatter,
  }: {
    labelFormatter: (
      label: string,
      payload: Array<{ payload: { date: string } }>
    ) => ReactNode;
  }) => (
    <p data-testid="tooltip-date">
      {labelFormatter('', [{ payload: { date: '2026-12-22' } }])}
    </p>
  ),
}));

const languages = [
  {
    locale: 'en' as const,
    messages: en,
    axis: ['Dec 21', 'Dec 22'],
    tooltip: 'Tuesday, December 22, 2026',
    peak: 'Peak day: Tuesday, Dec 22 - 1200 Clicks',
    total: '1,234',
    labels: ['Total Clicks', 'Avg per day', 'Peak day'],
  },
  {
    locale: 'vi' as const,
    messages: viMessages,
    axis: ['21 thg 12', '22 thg 12'],
    tooltip: 'Thứ Ba, 22 tháng 12, 2026',
    peak: 'Ngày cao điểm: Thứ Ba, 22 thg 12 - 1200 Nhấp chuột',
    total: '1.234',
    labels: ['Tổng số lượt nhấp', 'Trung bình mỗi ngày', 'Ngày cao điểm'],
  },
];

describe.each(['UTC', 'America/Los_Angeles', 'Asia/Ho_Chi_Minh'])(
  'DailyActivityChart in %s',
  (timeZone) => {
    beforeEach(() => {
      vi.stubEnv('TZ', timeZone);
    });
    afterEach(() => vi.unstubAllEnvs());

    it.each(languages)(
      'shows dates and labels in the chosen language ($locale)',
      ({ axis, labels, locale, messages, peak, tooltip, total }) => {
        render(
          <NextIntlClientProvider
            locale={locale}
            messages={messages}
            timeZone="UTC"
          >
            <DailyActivityChart
              clicksByDay={[
                { clicks: 1200, date: '2026-12-22' },
                { clicks: 34, date: '2026-12-21' },
              ]}
            />
          </NextIntlClientProvider>
        );

        expect(
          screen.getAllByTestId('axis-date').map((date) => date.textContent)
        ).toEqual(axis);
        expect(screen.getByTestId('tooltip-date').textContent).toBe(tooltip);
        expect(screen.getByText(peak)).toBeTruthy();
        // The totals are drawn twice: in the header and for small screens.
        for (const text of [total, ...labels]) {
          expect(screen.getAllByText(text)).toHaveLength(2);
        }
      }
    );
  }
);
