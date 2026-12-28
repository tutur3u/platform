// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vietnamese from '../../../messages/vi.json';

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  messages: {} as Record<string, string>,
  run: vi.fn(),
}));
vi.mock('@tuturuuu/ui/custom/account-logout', () => ({
  runAccountLogout: mocks.run,
}));
vi.mock('@tuturuuu/ui/custom/satellite-user-menu', () => ({
  SatelliteUserMenu: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@tuturuuu/ui/custom/satellite-user-menu-items', () => ({
  SatelliteUserMenuItems: ({ onLogout }: { onLogout: () => void }) => (
    <button type="button" onClick={onLogout}>
      log out
    </button>
  ),
}));
vi.mock('@/context/account-switcher-context', () => ({
  ACCOUNTS_QUERY_KEY: ['accounts'],
  useAccountSwitcher: () => ({
    activeAccountId: 'first',
    logout: mocks.logout,
  }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => mocks.messages[key] ?? key,
}));
vi.mock('./(dashboard)/[wsId]/workspace-list-actions', () => ({
  fetchWorkspaces: vi.fn(),
}));
vi.mock('./user-presence-indicator', () => ({ default: () => null }));

import { UserNavMenu } from './user-nav-menu';

it.each([
  ['English', en, 'Signing out…', 'Check sign-out'],
  ['Vietnamese', vietnamese, 'Đang đăng xuất…', 'Kiểm tra đăng xuất'],
])(
  'logs out the active account with %s messages',
  (_, catalog, running, retry) => {
    mocks.run.mockReset();
    mocks.messages = catalog.account_switcher;
    render(
      <UserNavMenu
        user={null}
        userName="Synthetic"
        locale="en"
        hideMetadata={false}
        secondaryLabel=""
        wsId={undefined}
        triggerRef={{ current: null }}
        onOpenSettings={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'log out' }));
    expect(mocks.run).toHaveBeenCalledExactlyOnceWith({
      accountId: 'first',
      logout: mocks.logout,
      copy: {
        running,
        failed: catalog.account_switcher.logout_failed,
        retry,
        reload: catalog.account_switcher.logout_reload,
        changed: catalog.account_switcher.logout_changed,
        signedIn: catalog.account_switcher.logout_signed_in,
      },
    });
    document.body.innerHTML = '';
  }
);
