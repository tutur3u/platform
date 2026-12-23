// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StructureImpl } from './structure-impl';

const route = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/i18n/routing', () => ({ supportedLocales: ['en', 'vi'] }));
vi.mock('@/context/sidebar-context', () => ({
  getSidebarCookieOptions: () => ({}),
  useSidebar: () => ({ behavior: 'expanded', handleBehaviorChange: vi.fn() }),
}));
vi.mock('@tuturuuu/satellite', () => ({
  AppsLauncherDialog: () => null,
  SidebarAppsDiscoverability: () => null,
  SidebarSettingsButton: () => null,
}));
vi.mock('@tuturuuu/satellite/apps-launcher-icons', () => ({
  getAppLauncherIcon: () => null,
}));
vi.mock('@tuturuuu/satellite/fixed-app-brand', () => ({
  FixedAppBrand: () => null,
}));
vi.mock('@tuturuuu/satellite/sidebar-structure', () => ({
  SidebarOverlayLayout: ({
    children,
    topRow,
  }: {
    children: ReactNode;
    topRow?: ReactNode;
  }) => (
    <>
      <p>{topRow ? 'Row above the page' : 'Sidebar'}</p>
      {children}
    </>
  ),
}));
vi.mock('./lazy-sidebar-components', () => ({
  useRecentSidebarItemsComponent: () => null,
  useSidebarActiveTimerComponent: () => null,
}));
vi.mock('./nav', () => ({ Nav: () => null }));

const root = document.documentElement;
const frame = async (pathname: string) => {
  route.pathname = pathname;
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { enabled: false, retry: false } },
        })
      }
    >
      <StructureImpl
        actions={null}
        defaultCollapsed={false}
        links={[]}
        notificationPopover={null}
        user={null}
        userPopover={null}
        workspace={null}
        wsId="personal"
      >
        <p>Page</p>
      </StructureImpl>
    </QueryClientProvider>
  );
  await screen.findByText('Page');
};

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  root.removeAttribute('data-desktop-shell');
});

describe('the row above the page in the desktop app', () => {
  it.each(['/personal', '/vi/personal', '/personal/'])(
    'replaces the sidebar on Home (%s)',
    async (pathname) => {
      root.setAttribute('data-desktop-shell', 'apps');
      await frame(pathname);
      expect(screen.getByText('Row above the page')).toBeVisible();
    }
  );

  // These pages fill the window, so a row would push their controls out of it.
  it.each([
    '/personal/whiteboards/board',
    '/personal/documents/document',
    '/personal/wiki/space/page',
    '/vi/personal/wiki',
  ])('leaves %s as it is', async (pathname) => {
    root.setAttribute('data-desktop-shell', 'apps');
    await frame(pathname);
    expect(screen.getByText('Sidebar')).toBeVisible();
  });

  it('never appears on the website', async () => {
    await frame('/personal');
    expect(screen.getByText('Sidebar')).toBeVisible();
  });
});
