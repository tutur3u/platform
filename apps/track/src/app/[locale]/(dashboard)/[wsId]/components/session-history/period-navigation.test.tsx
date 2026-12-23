import { cleanup, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeriodNavigation } from './period-navigation';
import type { ViewMode } from './session-types';

const intl = vi.hoisted(() => ({ locale: 'en' }));

vi.mock('next-intl', () => ({
  useLocale: () => intl.locale,
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/icons', () => ({
  ChevronLeft: () => null,
  ChevronRight: () => null,
}));

function renderPeriod(locale: string, viewMode: ViewMode) {
  intl.locale = locale;
  render(
    <PeriodNavigation
      viewMode={viewMode}
      currentDate={dayjs('2026-12-30T23:30:00')}
      onViewModeChange={vi.fn()}
      onPrevious={vi.fn()}
      onNext={vi.fn()}
      onToday={vi.fn()}
    />
  );
}

afterEach(cleanup);

describe('PeriodNavigation', () => {
  it.each([
    { viewMode: 'day' as const, text: 'December 30, 2026' },
    { viewMode: 'week' as const, text: 'Dec 28 - Jan 3, 2027' },
    { viewMode: 'month' as const, text: 'December 2026' },
  ])('shows the $viewMode in English', ({ viewMode, text }) => {
    renderPeriod('en', viewMode);

    expect(screen.getByText(text)).toBeTruthy();
  });

  it.each([
    { viewMode: 'day' as const, text: /30 tháng 12/i },
    { viewMode: 'week' as const, text: /28 thg 12 - 3 thg 1/ },
    { viewMode: 'month' as const, text: /tháng 12/i },
  ])('shows the $viewMode in Vietnamese', ({ viewMode, text }) => {
    renderPeriod('vi', viewMode);

    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText(/Dec|Jan/)).toBeNull();
  });
});
