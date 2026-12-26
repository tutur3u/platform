import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import postcss, { type Rule } from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileDock } from './components/ui/custom/mobile-shell/mobile-dock';
import { SatelliteBrand } from './components/ui/custom/satellite-brand';
import { SatelliteShell } from './components/ui/custom/satellite-shell';
import { SatelliteUserMenu } from './components/ui/custom/satellite-user-menu';
import { SidebarWorkspaceSelectSection } from './components/ui/custom/satellite-workspace-section';
import { Structure } from './components/ui/custom/structure';

const css = readFileSync(resolve(__dirname, 'desktop-shell.css'), 'utf8');
const root = document.documentElement;

interface ShellProps {
  hasActions?: boolean;
  isCollapsed?: boolean;
  switchesApps?: boolean;
}

function Shell({
  hasActions = true,
  isCollapsed = false,
  switchesApps = true,
}: ShellProps) {
  return (
    <>
      <SatelliteShell
        brand={{
          appName: 'Tasks',
          appHref: '/personal',
          centralHref: '/home',
          launcherLabel: 'Open apps',
          logo: <i />,
          onAppClick: () => {},
          actions: hasActions && <button type="button">New chat</button>,
        }}
        homeLabel="Home"
        isCollapsed={isCollapsed}
        setIsCollapsed={() => {}}
        sidebarContent={
          <>
            <button type="button">Workspace menu</button>
            <div data-slot="sidebar-apps-discoverability">Every app</div>
          </>
        }
        sidebarUtility={<button type="button">Settings</button>}
        userPopover={<button type="button">Account</button>}
      >
        Page
      </SatelliteShell>
      <MobileDock items={[]} label="Dock" switchesApps={switchesApps} />
    </>
  );
}

/** Shown means that no rule of the stylesheet hides it or a parent. */
function shown(element: Element | null): boolean {
  if (!element) throw new Error('The shell did not render this part');
  for (let at: Element | null = element; at; at = at.parentElement)
    if (getComputedStyle(at).display === 'none') return false;
  return true;
}
const text = (value: string) => screen.getByText(value);
const part = (selector: string) => document.querySelector(selector);

/** jsdom ignores @media, so this unwraps the blocks that match the width. */
function applyStylesheet(width: number) {
  const sheet = postcss.parse(css);
  sheet.walkAtRules('media', (media) => {
    const [, side, rem] =
      /\((min|max)-width: ([\d.]+)/.exec(media.params) ?? [];
    const limit = side === 'min' ? Number(rem) * 16 : Number(rem);
    const matches = side === 'min' ? width >= limit : width <= limit;
    if (matches) media.replaceWith(media.nodes ?? []);
    else media.remove();
  });
  const style = document.createElement('style');
  style.textContent = sheet.toString();
  document.head.replaceChildren(style);
}
const HEADER_ROW = '[data-slot="sidebar-header-row"]';
const DOCK = ['[data-slot="mobile-dock"]', '[data-slot="mobile-dock-fade"]'];
const dockRoom = () =>
  getComputedStyle(root).getPropertyValue('--mobile-dock-clearance');

const KEPT = ['Workspace menu', 'Settings', 'Account', 'New chat'];

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  root.setAttribute('data-ui', 'sorbet');
  applyStylesheet(1280);
});

afterEach(() => {
  cleanup();
  document.head.replaceChildren();
  root.removeAttribute('data-desktop-shell');
  root.removeAttribute('data-ui');
  vi.unstubAllGlobals();
});

// Desktop targets these names to hide the controls it draws itself. A rename
// would silently leave two copies of the same control on the page.
describe('desktop shell markup', () => {
  it('marks the workspace, settings and account controls in the sidebar', () => {
    render(
      <Structure
        isCollapsed={false}
        setIsCollapsed={() => {}}
        sidebarContent={
          <SidebarWorkspaceSelectSection>
            Workspace
          </SidebarWorkspaceSelectSection>
        }
        sidebarUtility={<button type="button">Settings</button>}
        userPopover={
          <SatelliteUserMenu name="Member" label="Account">
            Profile
          </SatelliteUserMenu>
        }
      >
        Page
      </Structure>
    );

    expect(part('[data-sidebar-workspace-select]')).toHaveTextContent(
      'Workspace'
    );
    expect(part('[data-slot="sidebar-utility-row"]')).toHaveTextContent(
      'Settings'
    );
    expect(
      part('[data-slot="sidebar-account-row"] [data-slot="account-trigger"]')
    ).toBe(screen.getByRole('button', { name: 'Account' }));
  });

  it('marks the top row when it replaces the sidebar', () => {
    render(
      <Structure
        isCollapsed={false}
        setIsCollapsed={() => {}}
        topRow={<button type="button">Workspace</button>}
      >
        Page
      </Structure>
    );
    expect(part('[data-slot="page-top-row"]')).toContainElement(
      text('Workspace')
    );
  });
});

describe('desktop shell stylesheet', () => {
  it('scopes every rule to a part the desktop app says it draws', () => {
    const selectors: string[] = [];
    postcss.parse(css).walkRules((rule: Rule) => {
      selectors.push(...rule.selectors);
    });
    expect(selectors.length).toBeGreaterThan(3);
    for (const selector of selectors)
      expect(selector).toMatch(/^:root\[data-desktop-shell~="[a-z]+"\]/);
  });

  it('reaches every app through the shared globals', () => {
    const globals = readFileSync(resolve(__dirname, 'globals.css'), 'utf8');
    expect(globals).toContain('@import "./desktop-shell.css";');
  });

  it.each([null, '', 'titlebar', 'apps-later'])(
    'leaves the website sidebar alone when the app draws %j',
    (drawn) => {
      if (drawn !== null) root.setAttribute('data-desktop-shell', drawn);
      render(<Shell />);
      for (const element of document.querySelectorAll('[data-shell-brand]'))
        expect(shown(element)).toBe(true);
      expect(shown(text('Every app'))).toBe(true);
      for (const dock of DOCK) expect(shown(part(dock))).toBe(true);
      for (const name of KEPT) expect(shown(text(name))).toBe(true);
    }
  );

  it.each(['apps', 'titlebar apps'])(
    'hides only the second way to switch apps when the app draws %j',
    (drawn) => {
      root.setAttribute('data-desktop-shell', drawn);
      render(<Shell />);
      const brand = document.querySelectorAll('[data-shell-brand]');
      // Logo, divider and app menu, in the sidebar and in the narrow top bar.
      expect(brand).toHaveLength(6);
      for (const element of brand) expect(shown(element)).toBe(false);
      expect(shown(text('Every app'))).toBe(false);
      for (const dock of DOCK) expect(shown(part(dock))).toBe(false);
      for (const name of KEPT) expect(shown(text(name))).toBe(true);
    }
  );

  it('gives back the room of a hidden dock on a narrow page', () => {
    applyStylesheet(480);
    render(<Shell />);
    expect(dockRoom()).toBe('');
    root.setAttribute('data-desktop-shell', 'apps');
    expect(dockRoom()).toBe('0px');
  });

  it("keeps a dock with the app's own pages, and its room", () => {
    root.setAttribute('data-desktop-shell', 'apps');
    applyStylesheet(480);
    render(<Shell switchesApps={false} />);
    for (const dock of DOCK) expect(shown(part(dock))).toBe(true);
    expect(dockRoom()).toBe('');
  });

  it.each([false, true])(
    'closes the header row without own actions, collapsed %j',
    (isCollapsed) => {
      root.setAttribute('data-desktop-shell', 'apps');
      const view = render(<Shell isCollapsed={isCollapsed} />);
      expect(shown(part(HEADER_ROW))).toBe(true);
      expect(shown(part(`${HEADER_ROW} [data-shell-brand]`))).toBe(false);
      view.rerender(<Shell hasActions={false} isCollapsed={isCollapsed} />);
      expect(shown(part(HEADER_ROW))).toBe(false);
      const next = part(HEADER_ROW)?.nextElementSibling as Element;
      expect(getComputedStyle(next).paddingTop).toBe('8px');
    }
  );

  it('keeps the logo on public pages, which have no app column', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(
      <SatelliteBrand
        appHref="/"
        appName="Public page"
        centralHref="/"
        logo={<i />}
      />
    );
    expect(shown(text('Public page'))).toBe(true);
  });
});
