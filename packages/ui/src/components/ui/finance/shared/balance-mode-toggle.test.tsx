import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceBalanceModeToggle } from './balance-mode-toggle';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const clearBalanceModeCookie = () => {
  document.cookie =
    'finance-balance-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
};

describe('FinanceBalanceModeToggle', () => {
  beforeEach(clearBalanceModeCookie);
  afterEach(() => {
    vi.restoreAllMocks();
    clearBalanceModeCookie();
  });

  it('selects audited on press, persisting and broadcasting the mode', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<FinanceBalanceModeToggle />);

    const audited = screen.getByRole('tab', { name: 'audited_mode' });
    fireEvent.mouseDown(audited);
    fireEvent.click(audited);

    expect(audited).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'ledger_mode' })).toHaveAttribute(
      'aria-selected',
      'false'
    );
    expect(document.cookie).toContain('finance-balance-mode=audited');
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'finance-balance-mode-change' })
    );
  });
});
