// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import Layout from './layout';

const { getNavigationLinks, getWorkspace, invoicesState, passthrough, empty } =
  vi.hoisted(() => ({
    getNavigationLinks: vi.fn((_input: { invoicesEnabled?: boolean }) => []),
    invoicesState: vi.fn(() => 'off'),
    getWorkspace: vi.fn(async (id: string) => ({ id })),
    passthrough: ({ children }: { children: ReactNode }) => children,
    empty: () => null,
  }));

// Use Start's real catch-all and navigation shim. Keep Finance's layout,
// UserNavClient, satellite factory and SettingsDialog in the render path.
vi.mock('next/navigation', () =>
  vi.importActual('@tuturuuu/start-bridge/next/navigation')
);
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/headers', () => ({
  headers: () => new Headers(),
  cookies: () => ({}),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: () => ({ id: 'actor' }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: (id: string) => ({
    id: id === 'personal' ? 'resolved-personal' : id,
    joined: true,
  }),
  getPermissions: () => null,
  getWorkspaceConfig: () => 'USD',
}));
vi.mock('@tuturuuu/satellite/workspace-layout-helpers', () => ({
  getSidebarBehaviorUpdatedAt: empty,
  getSidebarCollapsedState: empty,
  parseSidebarBehavior: empty,
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({}));
vi.mock('@tuturuuu/satellite/notification-popover', () => ({ default: empty }));
vi.mock('@tuturuuu/supabase/next/realtime-log-provider', () => ({
  RealtimeLogProvider: empty,
}));
vi.mock('@tuturuuu/ui/finance/command/finance-command-provider', () => ({
  FinanceCommandProvider: empty,
}));
vi.mock('@tuturuuu/ui/finance/finance-route-context', () => ({
  FinanceRouteProvider: empty,
}));
vi.mock('@tuturuuu/ui/finance/shared/finance-layout-controls', () => ({
  FinanceLayoutControls: empty,
}));
vi.mock('@tuturuuu/ui/finance/shared/quick-actions', () => ({
  QuickActions: empty,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  WorkspaceVisibilityProvider: passthrough,
}));
vi.mock('@/context/sidebar-context', () => ({
  SidebarProvider: passthrough,
  useSidebar: empty,
}));
vi.mock('@/lib/fee-lock-access', () => ({ isFeeLockEnabled: () => false }));
vi.mock('@/lib/invoices-state', () => ({
  getFinanceInvoicesState: invoicesState,
}));
vi.mock('../../navbar-actions', () => ({ default: empty }));
vi.mock('./navigation', () => ({ getNavigationLinks }));
vi.mock('./structure', () => ({
  Structure: ({ userPopover }: { userPopover: ReactNode }) => userPopover,
}));
vi.mock('@tuturuuu/satellite/create-user-nav', () => ({
  createUserNav: (
    Client: ComponentType<{ user: { id: string }; locale: string }>
  ) =>
    function SignedInNav() {
      return <Client user={{ id: 'actor' }} locale="en" />;
    },
}));
vi.mock('@tuturuuu/satellite/user-nav-client', () => ({
  default: ({ settingsDialog }: { settingsDialog: ReactNode }) =>
    settingsDialog,
}));
vi.mock('@tuturuuu/internal-api/workspaces', () => ({ getWorkspace }));
vi.mock('@tuturuuu/satellite/account-settings', () => ({
  createAccountSettingsNavGroup: () => ({ items: [] }),
  SatelliteAccountSettingsPanel: empty,
}));
vi.mock('@tuturuuu/satellite/workspace-settings', () => ({
  createWorkspaceSettingsNavGroup: () => ({ items: [] }),
  SatelliteWorkspaceSettingsPanel: empty,
}));
vi.mock('@tuturuuu/ui/custom/settings-dialog-shell', () => ({
  SettingsDialogShell: ({
    navItems,
  }: {
    navItems: { items: { name: string; label: string }[] }[];
  }) =>
    navItems.flatMap((group) =>
      group.items.map((item) => (
        <button type="button" key={item.name}>
          {item.label}
        </button>
      ))
    ),
}));
vi.mock('@tuturuuu/ui/custom/settings/appearance-settings', () => ({}));
vi.mock('@tuturuuu/ui/custom/settings/keyboard-shortcuts-settings', () => ({}));
vi.mock('@tuturuuu/ui/custom/settings/lunar-calendar-settings', () => ({}));
vi.mock('@tuturuuu/ui/custom/settings/sidebar-settings', () => ({}));
vi.mock('@/components/settings/finance/debt-loan-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/default-currency-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/experimental-finance-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/finance-navigation-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/invoice-module-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/invoice-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/invoice-visibility-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/transaction-defaults-settings', () => ({
  default: empty,
}));
vi.mock('@/components/settings/finance/wallet-display-settings', () => ({
  default: empty,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([
  ['team', 'team'],
  ['personal', 'resolved-personal'],
])('offers Invoices for %s with the module off', async (segment, id) => {
  const tree = await Layout({
    children: null,
    params: Promise.resolve({ wsId: segment }),
  });
  const root = createRootRoute({ component: Outlet });
  const route = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => tree,
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    basepath: '/finance',
    history: createMemoryHistory({
      initialEntries: ['/finance/' + segment + '/categories'],
    }),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  await screen.findByRole('button', { name: 'settings.finance.general' });
  expect(
    screen.queryByRole('button', { name: 'settings.finance.invoices_module' })
  ).not.toBeNull();
  await waitFor(() => expect(getWorkspace).toHaveBeenCalledWith(id));
});

it.each([
  ['on', true],
  ['off', false],
  ['unknown', true],
])(
  'with the Invoices setting %s, lists the module: %s',
  async (state, listed) => {
    invoicesState.mockReturnValue(state);
    await Layout({ children: null, params: Promise.resolve({ wsId: 'team' }) });
    expect(getNavigationLinks.mock.calls[0]?.[0].invoicesEnabled).toBe(listed);
  }
);
