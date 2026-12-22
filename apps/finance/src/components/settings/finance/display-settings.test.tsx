// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceDisplaySettings } from './display-settings';

const mocks = vi.hoisted(() => ({ permission: vi.fn() }));

vi.mock('@tuturuuu/ui/hooks/use-workspace-permission', () => ({
  useWorkspacePermission: mocks.permission,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const user = { id: 'user-1' } as WorkspaceUser;

describe('FinanceDisplaySettings', () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.permission.mockReset().mockReturnValue({ hasPermission: true });
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
    document.cookie =
      'finance-include-confidential=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
    document.cookie =
      'finance-balance-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
  });

  it('persists hide numbers default, include confidential, and balance mode in Settings -> Finance', () => {
    render(<FinanceDisplaySettings workspaceId="ws-1" user={user} />);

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

  it.each([
    { state: 'denied', hasPermission: false },
    { state: 'unknown', hasPermission: undefined },
  ])(
    'hides include confidential while view_confidential_amount is $state',
    ({ hasPermission }) => {
      mocks.permission.mockReturnValue({ hasPermission });
      render(<FinanceDisplaySettings workspaceId="ws-1" user={user} />);

      expect(mocks.permission).toHaveBeenCalledWith(
        expect.objectContaining({
          permission: 'view_confidential_amount',
          wsId: 'ws-1',
        })
      );
      expect(screen.getAllByRole('switch')).toHaveLength(1);
      expect(
        screen.queryByText('finance-overview.include-confidential')
      ).toBeNull();
    }
  );

  it('hides include confidential without a signed-in user', () => {
    render(<FinanceDisplaySettings workspaceId="ws-1" user={null} />);

    expect(mocks.permission).not.toHaveBeenCalled();
    expect(screen.getAllByRole('switch')).toHaveLength(1);
  });
});
