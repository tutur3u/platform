import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportControls } from './controls';
import { FinanceReportTranslation } from './report-translation';

vi.mock('next/navigation', () => ({
  usePathname: () => '/ws-1',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

describe('ReportControls', () => {
  beforeEach(() => {
    document.cookie =
      'finance-balance-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
  });

  it('omits duplicate visibility and confidential switches and shows the active balance mode label', () => {
    render(
      <FinanceReportTranslation.Provider value={(key) => key}>
        <ReportControls
          range={{ startDate: '2026-12-01', endDate: '2026-12-31' }}
          preset="this-month"
          label="Dec 1 – 31, 2026"
        />
      </FinanceReportTranslation.Provider>
    );

    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getByText('ledger')).toBeInTheDocument();

    act(() => {
      document.cookie = 'finance-balance-mode=audited;path=/';
      window.dispatchEvent(new Event('finance-balance-mode-change'));
    });

    expect(screen.getByText('audited')).toBeInTheDocument();
  });
});
