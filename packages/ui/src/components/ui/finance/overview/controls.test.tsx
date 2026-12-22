import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportControls } from './controls';
import { FinanceReportTranslation } from './report-translation';

const mocks = vi.hoisted(() => ({ replace: vi.fn(), search: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/ws-1',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('../../select', () => ({
  Select: ({ onValueChange }: { onValueChange: (value: string) => void }) => (
    <button type="button" onClick={() => onValueChange('last30')}>
      change period
    </button>
  ),
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

describe('ReportControls', () => {
  beforeEach(() => {
    mocks.replace.mockClear();
    mocks.search = '';
    document.cookie =
      'finance-balance-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
  });

  it('omits duplicate visibility and confidential switches and shows the active balance mode label', () => {
    render(
      <FinanceReportTranslation.Provider value={(key) => key}>
        <ReportControls
          range={{ startDate: '2026-12-01', endDate: '2026-12-31' }}
          preset="month"
          label="Dec 1 – 31, 2026"
        />
      </FinanceReportTranslation.Provider>
    );

    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getByText('wallet_balances_ledger')).toBeInTheDocument();

    act(() => {
      document.cookie = 'finance-balance-mode=audited;path=/';
      window.dispatchEvent(new Event('finance-balance-mode-change'));
    });

    expect(screen.getByText('wallet_balances_audited')).toBeInTheDocument();
  });

  it('puts the hide-numbers button beside the period picker', () => {
    render(
      <FinanceReportTranslation.Provider value={(key) => key}>
        <ReportControls
          range={{ startDate: '2026-12-01', endDate: '2026-12-31' }}
          preset="month"
          label="Dec 1 – 31, 2026"
        />
      </FinanceReportTranslation.Provider>
    );

    expect(
      screen.getByRole('button', { name: 'change period' }).nextElementSibling
    ).toBe(screen.getByRole('button', { name: 'show_confidential' }));
  });

  it('drops a stale includeConfidential value when the period changes', () => {
    mocks.search = 'includeConfidential=false&view=date';
    render(
      <FinanceReportTranslation.Provider value={(key) => key}>
        <ReportControls
          range={{ startDate: '2026-12-01', endDate: '2026-12-31' }}
          preset="month"
          label="Dec 1 – 31, 2026"
        />
      </FinanceReportTranslation.Provider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'change period' }));
    expect(mocks.replace).toHaveBeenCalledWith('/ws-1?period=last30', {
      scroll: false,
    });
  });
});
