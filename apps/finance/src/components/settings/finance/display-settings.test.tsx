// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceDisplaySettings } from './display-settings';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

describe('FinanceDisplaySettings', () => {
  beforeEach(() => {
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
    document.cookie =
      'finance-include-confidential=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
    document.cookie =
      'finance-balance-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
  });

  it('persists hide numbers default, include confidential, and balance mode in Settings -> Finance', () => {
    render(<FinanceDisplaySettings />);

    const hideNumbers = screen.getByRole('switch', {
      name: 'transaction-data-table.hide_confidential',
    });
    expect(hideNumbers.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(hideNumbers);
    expect(document.cookie).toContain('finance-confidential-mode=false');

    const includeConfidential = screen.getByRole('switch', {
      name: 'finance-overview.include-confidential',
    });
    expect(includeConfidential.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(includeConfidential);
    expect(document.cookie).toContain('finance-include-confidential=false');

    const audited = screen.getByRole('tab', { name: 'audited_mode' });
    fireEvent.mouseDown(audited);
    fireEvent.click(audited);
    expect(document.cookie).toContain('finance-balance-mode=audited');
  });
});
