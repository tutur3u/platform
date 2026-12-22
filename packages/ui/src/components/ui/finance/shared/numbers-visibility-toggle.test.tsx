import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceNumbersVisibilityToggle } from './numbers-visibility-toggle';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

describe('FinanceNumbersVisibilityToggle', () => {
  beforeEach(() => {
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;Secure';
  });

  it('renders an icon-only toggle by default and persists visibility state', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

    render(<FinanceNumbersVisibilityToggle />);

    const toggle = screen.getByRole('button', {
      name: 'show_confidential',
    });
    expect(toggle.textContent).toBe('');
    fireEvent.click(toggle);

    expect(document.cookie).toContain('finance-confidential-mode=false');
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'finance-confidential-mode-change',
      })
    );
    expect(
      screen.getByRole('button', {
        name: 'hide_confidential',
      })
    ).toBeVisible();
  });
});
