// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SidebarStructureProps } from './sidebar-structure';
import { OfficeStructure } from './office-structure';

const path = vi.hoisted(() => ({ value: '/internal' }));
vi.mock('next/navigation', () => ({ usePathname: () => path.value }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../utils/workspace-actions', () => ({
  fetchSatelliteWorkspaces: vi.fn(),
}));
vi.mock('@tuturuuu/ui/custom/workspace-select', () => ({
  WorkspaceSelect: ({
    resolveNextPathname,
  }: {
    resolveNextPathname: (v: { nextSlug: string }) => string;
  }) => (
    <a href={resolveNextPathname({ nextSlug: 'personal' })}>Switch workspace</a>
  ),
}));
vi.mock('./sidebar-structure', () => ({
  SidebarStructure: ({
    appId,
    links,
    showSuiteApps,
    workspaceSelect,
    userPopover,
    children,
  }: SidebarStructureProps) => (
    <>
      <nav aria-label={appId} data-suite-apps={String(Boolean(showSuiteApps))}>
        <a href={links[0]?.href}>{links[0]?.title}</a>
        {workspaceSelect?.({ isCollapsed: false, standalone: true })}
        {userPopover}
      </nav>
      {children}
    </>
  ),
}));

afterEach(cleanup);
function openOffice(app: 'slides' | 'sheets', pathname = '/internal') {
  path.value = pathname;
  render(
    <OfficeStructure
      app={app}
      webAppUrl="https://tuturuuu.com"
      workspace={{
        id: '00000000-0000-0000-0000-000000000000',
        name: 'Internal',
        personal: false,
      }}
      defaultCollapsed={false}
      actions={null}
      notificationPopover={null}
      userPopover={<button type="button">Account</button>}
    >
      Workspace contents
    </OfficeStructure>
  );
}

it.each(['slides', 'sheets'] as const)(
  'keeps %s navigation and account controls around a workspace',
  (app) => {
    openOffice(app);
    expect(
      screen
        .getByRole('navigation', { name: app })
        .getAttribute('data-suite-apps')
    ).toBe('true');
    expect(screen.getByRole('link', { name: app }).getAttribute('href')).toBe(
      '/internal'
    );
    expect(
      screen
        .getByRole('link', { name: 'Switch workspace' })
        .getAttribute('href')
    ).toBe('/personal');
    expect(screen.getByRole('button', { name: 'Account' })).toBeTruthy();
    expect(screen.getByText('Workspace contents')).toBeTruthy();
  }
);

it('leaves the presentation full screen', () => {
  openOffice('slides', '/internal/deck/present');
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.getByText('Workspace contents')).toBeTruthy();
});
