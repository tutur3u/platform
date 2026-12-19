// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppBrandId } from './fixed-app-brand';
import { SidebarStructure } from './sidebar-structure';

const shell = vi.hoisted(() => ({
  available: ['documents', 'slides', 'sheets', 'forms'],
  setAppsLauncherOpen: vi.fn(),
  workspaceIds: [] as (string | undefined)[],
}));

vi.mock('next/navigation', () => ({ usePathname: () => '/internal' }));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('cookies-next', () => ({ setCookie: vi.fn() }));
vi.mock('../constants/common', () => ({
  SIDEBAR_COLLAPSED_COOKIE_NAME: 'sidebar-collapsed',
}));
vi.mock('@tuturuuu/ui/hooks/use-settings-dialog-url-state', () => ({
  useSettingsDialogUrlState: () => ({ open: false }),
}));
vi.mock('../context/sidebar-context', () => ({
  getSidebarCookieOptions: () => ({}),
  useSidebar: () => ({ behavior: 'expanded', handleBehaviorChange: vi.fn() }),
}));
vi.mock('@tuturuuu/ui/custom/use-satellite-shell', () => ({
  useSatelliteShell: () => ({
    appsLauncherOpen: false,
    backButton: { title: 'Back' },
    behavior: 'expanded',
    closeOnMobile: vi.fn(),
    expandSidebar: vi.fn(),
    handleToggle: vi.fn(),
    isCollapsed: false,
    mobileSidebarOpen: false,
    navState: { currentLinks: [], history: [], titleHistory: [] },
    onMouseEnter: vi.fn(),
    onMouseLeave: vi.fn(),
    setAppsLauncherOpen: shell.setAppsLauncherOpen,
    setIsCollapsed: vi.fn(),
    setNavState: vi.fn(),
  }),
}));
vi.mock('@tuturuuu/ui/custom/satellite-shell', () => ({
  SatelliteShell: ({ sidebarContent }: { sidebarContent: ReactNode }) => (
    <aside>{sidebarContent}</aside>
  ),
}));
vi.mock('./sidebar-structure-content', () => ({
  SidebarStructureContent: ({ extraContent }: { extraContent: ReactNode }) => (
    <div data-testid="extra">{extraContent}</div>
  ),
}));
// Only the access query is replaced; the real Apps section renders.
vi.mock('./use-apps-launcher-access', () => ({
  useAppsLauncherAccess:
    (_open: boolean, workspace?: { id: string } | null) =>
    (app: { slug: string }) => {
      shell.workspaceIds.push(workspace?.id);
      return shell.available.includes(app.slug) ? 'allowed' : 'blocked';
    },
}));
vi.mock('./apps-launcher', () => ({ AppsLauncherDialog: () => null }));
vi.mock('./sidebar-overlay-layout', () => ({
  SidebarOverlayLayout: () => null,
}));
vi.mock('@tuturuuu/ui/custom/sidebar-footer-actions', () => ({
  SidebarFooterActions: () => null,
}));
vi.mock('@tuturuuu/ui/custom/tuturuuu-logo', () => ({
  TuturuuLogo: () => null,
}));
vi.mock('./sidebar-settings-button', () => ({
  SidebarSettingsButton: () => null,
}));
vi.mock('./workspace-selector-context', () => ({
  WorkspaceSelectorProvider: ({ children }: { children: ReactNode }) =>
    children,
}));

afterEach(() => {
  cleanup();
  shell.workspaceIds = [];
});

function renderStructure(
  appId: AppBrandId,
  props: { showSuiteApps?: boolean; sidebarContentAfter?: ReactNode } = {}
) {
  render(
    <SidebarStructure
      actions={null}
      appId={appId}
      links={[]}
      userPopover={null}
      workspace={null}
      wsId="ws-1"
      {...props}
    >
      Workspace contents
    </SidebarStructure>
  );
  return screen.getByTestId('extra');
}

function appsSection() {
  return screen.queryByRole('navigation', { name: 'apps' });
}

it.each(['documents', 'slides', 'sheets', 'forms'] as const)(
  'shows the Apps section in %s when asked',
  (appId) => {
    const extra = renderStructure(appId, { showSuiteApps: true });
    const section = appsSection();
    expect(section && extra.contains(section)).toBe(true);
    const slugs = Array.from(
      section?.querySelectorAll('[data-app-slug]') ?? []
    ).map((link) => link.getAttribute('data-app-slug'));
    expect(slugs).toEqual(
      ['documents', 'slides', 'sheets', 'forms'].filter(
        (slug) => slug !== appId
      )
    );
    expect(new Set(shell.workspaceIds)).toEqual(new Set(['ws-1']));
    screen.getByRole('button', { name: 'all_apps' }).click();
    expect(shell.setAppsLauncherOpen).toHaveBeenCalledWith(true);
  }
);

it('keeps the Apps section out of other apps and by default', () => {
  renderStructure('calendar', { showSuiteApps: true });
  expect(appsSection()).toBeNull();
  cleanup();
  renderStructure('documents');
  expect(appsSection()).toBeNull();
});

it('puts the Apps section before the app sidebar content', () => {
  const extra = renderStructure('documents', {
    showSuiteApps: true,
    sidebarContentAfter: <p>App panel</p>,
  });
  const panel = screen.getByText('App panel');
  const section = appsSection();
  expect(extra.contains(panel)).toBe(true);
  expect(
    section &&
      section.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});
