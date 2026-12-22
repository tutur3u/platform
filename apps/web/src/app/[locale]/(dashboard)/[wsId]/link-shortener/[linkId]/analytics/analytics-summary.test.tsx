// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import viMessages from '../../../../../../../../messages/vi.json';
import { AnalyticsSummary } from './analytics-summary';

const languages = [
  {
    locale: 'en' as const,
    messages: en,
    first: ['12/21/2026', '1:05:09 PM'],
    last: ['12/22/2026', '2:06:10 PM'],
    average: 'Avg per day',
    never: 'Never',
  },
  {
    locale: 'vi' as const,
    messages: viMessages,
    first: ['21/12/2026', '13:05:09'],
    last: ['22/12/2026', '14:06:10'],
    average: 'Trung bình mỗi ngày',
    never: 'Chưa bao giờ',
  },
];

function mount(
  { locale, messages }: (typeof languages)[number],
  lastClickAt: string | null
) {
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <AnalyticsSummary
        analytics={{
          first_click_at: '2026-12-21T13:05:09Z',
          last_click_at: lastClickAt,
          total_clicks: 4,
          unique_visitors: 2,
        }}
      />
    </NextIntlClientProvider>
  );
}

describe('AnalyticsSummary', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'UTC');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(languages)(
    'shows the first and last click in the chosen language ($locale)',
    (language) => {
      mount(language, '2026-12-22T14:06:10Z');

      // Text queries treat the narrow space before AM and PM as a space.
      for (const text of [
        ...language.first,
        ...language.last,
        language.average,
      ]) {
        expect(screen.getByText(text)).toBeTruthy();
      }
    }
  );

  it.each(languages)(
    'says when there is no last click ($locale)',
    (language) => {
      mount(language, null);

      expect(screen.getByText(language.never)).toBeTruthy();
    }
  );
});
