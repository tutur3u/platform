/** @vitest-environment jsdom */

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GroupedSession } from '@/lib/time-tracking-helper';
import SessionsTable from './sessions-table';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function month(period: string): GroupedSession {
  return {
    title: `Sample - ${period}`,
    category: null,
    sessions: [],
    totalDuration: 60,
    periodDuration: 60,
    firstStartTime: '2024-03-05T03:00:00.000Z',
    lastEndTime: null,
    status: 'completed',
    user: { displayName: 'Sample', avatarUrl: null },
    period,
  };
}

describe('SessionsTable', () => {
  it.each(['2024-03', '2024-03-01'])('names the month of %s', (period) => {
    render(
      <SessionsTable
        onLimitChange={vi.fn()}
        onPageChange={vi.fn()}
        onViewDetails={vi.fn()}
        period="month"
        sessions={[month(period)]}
      />
    );
    expect(screen.getAllByText('March 2024').length).toBeGreaterThan(0);
  });
});
