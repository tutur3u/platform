// @vitest-environment jsdom
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SIDEBAR_APPS_HINT_DISMISSED_KEY,
  SidebarAppsDiscoverability,
} from './apps-launcher-sidebar-cue';

const storage = new Map<string, string>();
const mockLocalStorage = {
  clear: () => storage.clear(),
  getItem: (key: string) => storage.get(key) ?? null,
  key: (index: number) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
  removeItem: (key: string) => storage.delete(key),
  setItem: (key: string, value: string) => storage.set(key, value),
};

describe('SidebarAppsDiscoverability', () => {
  beforeEach(() => {
    storage.clear();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: mockLocalStorage,
    });
  });

  afterEach(() => {
    cleanup();
    storage.clear();
  });

  it('renders All apps and the one-time Platform switcher hint until dismissed', () => {
    const onOpenApps = vi.fn();
    render(
      <TooltipProvider>
        <SidebarAppsDiscoverability
          allAppsLabel="All apps"
          appsLauncherOpen={false}
          dismissHintLabel="Dismiss hint"
          hintText="Switch apps from Platform ▾ above."
          isCollapsed={false}
          onOpenApps={onOpenApps}
        />
      </TooltipProvider>
    );

    const button = screen.getByRole('button', { name: 'All apps' });
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(screen.getByRole('note').textContent).toContain(
      'Switch apps from Platform ▾ above.'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss hint' }));

    expect(screen.queryByRole('note')).toBeNull();
    expect(storage.get(SIDEBAR_APPS_HINT_DISMISSED_KEY)).toBe('1');
    expect(onOpenApps).not.toHaveBeenCalled();
  });

  it('stays hidden on mount when already dismissed in localStorage', () => {
    storage.set(SIDEBAR_APPS_HINT_DISMISSED_KEY, '1');

    render(
      <TooltipProvider>
        <SidebarAppsDiscoverability
          allAppsLabel="Tất cả ứng dụng"
          appsLauncherOpen={false}
          dismissHintLabel="Ẩn gợi ý"
          hintText="Mở ứng dụng tại Nền tảng ▾ phía trên."
          isCollapsed={false}
          onOpenApps={vi.fn()}
        />
      </TooltipProvider>
    );

    expect(
      screen.getByRole('button', { name: 'Tất cả ứng dụng' })
    ).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('opens the Platform switcher and persists hint dismissal when All apps is clicked', () => {
    const onOpenApps = vi.fn();

    render(
      <TooltipProvider>
        <SidebarAppsDiscoverability
          allAppsLabel="All apps"
          appsLauncherOpen={false}
          dismissHintLabel="Dismiss hint"
          hintText="Switch apps from Platform ▾ above."
          isCollapsed={false}
          onOpenApps={onOpenApps}
        />
      </TooltipProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'All apps' }));

    expect(onOpenApps).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('note')).toBeNull();
    expect(storage.get(SIDEBAR_APPS_HINT_DISMISSED_KEY)).toBe('1');
  });

  it('auto-dismisses the hint when the Platform switcher opens from the header', () => {
    const { rerender } = render(
      <TooltipProvider>
        <SidebarAppsDiscoverability
          allAppsLabel="All apps"
          appsLauncherOpen={false}
          dismissHintLabel="Dismiss hint"
          hintText="Switch apps from Platform ▾ above."
          isCollapsed={false}
          onOpenApps={vi.fn()}
        />
      </TooltipProvider>
    );

    expect(screen.getByRole('note')).toBeTruthy();

    act(() => {
      rerender(
        <TooltipProvider>
          <SidebarAppsDiscoverability
            allAppsLabel="All apps"
            appsLauncherOpen={true}
            dismissHintLabel="Dismiss hint"
            hintText="Switch apps from Platform ▾ above."
            isCollapsed={false}
            onOpenApps={vi.fn()}
          />
        </TooltipProvider>
      );
    });

    expect(screen.queryByRole('note')).toBeNull();
    expect(storage.get(SIDEBAR_APPS_HINT_DISMISSED_KEY)).toBe('1');
  });

  it('keeps the All apps icon button and hides the expanded hint when collapsed', () => {
    render(
      <TooltipProvider>
        <SidebarAppsDiscoverability
          allAppsLabel="All apps"
          appsLauncherOpen={false}
          dismissHintLabel="Dismiss hint"
          hintText="Switch apps from Platform ▾ above."
          isCollapsed={true}
          onOpenApps={vi.fn()}
        />
      </TooltipProvider>
    );

    expect(screen.getByRole('button', { name: 'All apps' })).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
  });
});
