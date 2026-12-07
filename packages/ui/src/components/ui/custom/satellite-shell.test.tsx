import { act, cleanup, render, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavLink } from './navigation';
import { Structure } from './structure';
import { useSatelliteShell } from './use-satellite-shell';

const emptyLinks: NavLink[] = [];
let mobile = false;
let notifyResize = () => {};
beforeEach(() => {
  mobile = false;
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({
      matches: mobile,
      media,
      onchange: null,
      addEventListener: (_event: string, listener: () => void) => {
        notifyResize = listener;
      },
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('framework-independent satellite shell', () => {
  it('releases the mobile body scroll lock when resized to desktop', () => {
    mobile = true;
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('scrollY', 120);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const props = {
      isCollapsed: false,
      setIsCollapsed: vi.fn(),
      children: 'Page content',
    };
    const { rerender } = render(
      <Structure {...props} mobileSidebarOpen={false} />
    );
    expect(document.body.style.position).toBe('');
    rerender(<Structure {...props} mobileSidebarOpen />);
    expect(document.body.style.position).toBe('fixed');
    expect(document.body.style.top).toBe('-120px');
    expect(document.body.style.width).toBe('100%');
    act(() => {
      mobile = false;
      vi.stubGlobal('innerWidth', 768);
      notifyResize();
    });
    expect(document.body.style.position).toBe('');
    expect(document.body.style.top).toBe('');
    expect(document.body.style.width).toBe('');
    expect(scrollTo).toHaveBeenCalledWith(0, 120);
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    'starts mobile closed with desktop collapsed=%s',
    (defaultCollapsed) => {
      mobile = true;
      const persistCollapsed = vi.fn();
      const handleBehaviorChange = vi.fn();
      const { result } = renderHook(() =>
        useSatelliteShell({
          pathname: '/',
          links: emptyLinks,
          backLabel: 'Back',
          defaultCollapsed,
          behavior: defaultCollapsed ? 'collapsed' : 'expanded',
          persistCollapsed,
          handleBehaviorChange,
        })
      );
      expect(result.current.isCollapsed).toBe(true);
      expect(result.current.mobileSidebarOpen).toBe(false);
      act(() => result.current.handleToggle());
      expect(result.current.isCollapsed).toBe(false);
      act(() => result.current.handleToggle());
      expect(result.current.isCollapsed).toBe(true);
      expect(persistCollapsed).not.toHaveBeenCalled();
      expect(handleBehaviorChange).not.toHaveBeenCalled();
      act(() => {
        mobile = false;
        notifyResize();
      });
      expect(result.current.isCollapsed).toBe(defaultCollapsed);
    }
  );

  it.each(['expanded', 'collapsed'] as const)(
    'retains desktop %s and persists toggles',
    (behavior) => {
      const persistCollapsed = vi.fn();
      const handleBehaviorChange = vi.fn();
      const { result } = renderHook(() =>
        useSatelliteShell({
          pathname: '/',
          links: emptyLinks,
          backLabel: 'Back',
          behavior,
          persistCollapsed,
          handleBehaviorChange,
        })
      );
      expect(result.current.isCollapsed).toBe(behavior === 'collapsed');
      act(() => result.current.handleToggle());
      expect(persistCollapsed).toHaveBeenCalledWith(behavior === 'expanded');
      expect(handleBehaviorChange).toHaveBeenCalledWith(
        behavior === 'expanded' ? 'collapsed' : 'expanded'
      );
    }
  );

  it('preserves route-driven submenus, back navigation and collapse persistence', () => {
    const persistCollapsed = vi.fn();
    const links: NavLink[] = [
      {
        title: 'Workspace',
        children: [
          { title: 'Tasks', href: '/tasks' },
          { title: 'Calendar', href: '/calendar' },
        ],
      },
    ];
    const { result, rerender } = renderHook(
      ({ pathname }) =>
        useSatelliteShell({
          pathname,
          links,
          backLabel: 'Back',
          persistCollapsed,
        }),
      { initialProps: { pathname: '/tasks' } }
    );
    expect(result.current.navState.titleHistory).toEqual(['Workspace']);
    act(() => result.current.backButton.onClick?.());
    expect(result.current.navState.history).toEqual([]);
    act(() => result.current.handleToggle());
    expect(result.current.isCollapsed).toBe(true);
    expect(persistCollapsed).toHaveBeenCalledWith(true);
    rerender({ pathname: '/calendar' });
    expect(result.current.navState.titleHistory).toEqual(['Workspace']);
  });

  it('server-renders a collapsed desktop rail when behavior stays expanded', () => {
    function ServerShell() {
      const shell = useSatelliteShell({
        pathname: '/',
        links: emptyLinks,
        backLabel: 'Back',
        behavior: 'expanded',
        defaultCollapsed: true,
      });
      return <div data-collapsed={String(shell.isCollapsed)} />;
    }

    expect(renderToString(<ServerShell />)).toContain('data-collapsed="true"');

    const paints: boolean[] = [];
    function Probe() {
      const shell = useSatelliteShell({
        pathname: '/',
        links: emptyLinks,
        backLabel: 'Back',
        behavior: 'expanded',
        defaultCollapsed: true,
      });
      paints.push(shell.isCollapsed);
      return null;
    }

    render(<Probe />);
    expect(paints[0]).toBe(true);
    expect(paints.every((collapsed) => collapsed)).toBe(true);
  });

  it('applies a later desktop behavior change after the first paint', () => {
    const paints: boolean[] = [];
    function Probe({ behavior }: { behavior: 'expanded' | 'collapsed' }) {
      const shell = useSatelliteShell({
        pathname: '/',
        links: emptyLinks,
        backLabel: 'Back',
        behavior,
        defaultCollapsed: false,
      });
      paints.push(shell.isCollapsed);
      return null;
    }

    const { rerender } = render(<Probe behavior="expanded" />);
    expect(paints.every((collapsed) => collapsed === false)).toBe(true);
    rerender(<Probe behavior="collapsed" />);
    expect(paints.at(-1)).toBe(true);
  });

  it('keeps the expanded footer mounted until Settings closes', () => {
    const { result, rerender } = renderHook(
      ({
        behavior,
        settingsOpen,
      }: {
        behavior: 'expanded' | 'minimal';
        settingsOpen: boolean;
      }) =>
        useSatelliteShell({
          pathname: '/',
          links: emptyLinks,
          backLabel: 'Back',
          behavior,
          holdBehavior: settingsOpen,
        }),
      { initialProps: { behavior: 'expanded', settingsOpen: true } }
    );

    rerender({ behavior: 'minimal', settingsOpen: true });
    expect(result.current.behavior).toBe('expanded');
    expect(result.current.isCollapsed).toBe(false);

    rerender({ behavior: 'minimal', settingsOpen: false });
    expect(result.current.behavior).toBe('minimal');
    expect(result.current.isCollapsed).toBe(true);
  });

  it.each(['hover', 'minimal'] as const)(
    'rests collapsed and opens as an overlay in %s mode',
    (behavior) => {
      const handleBehaviorChange = vi.fn();
      const links: NavLink[] = [];
      const { result } = renderHook(() =>
        useSatelliteShell({
          pathname: '/',
          links,
          backLabel: 'Back',
          behavior,
          handleBehaviorChange,
        })
      );
      expect(result.current.isCollapsed).toBe(true);
      act(() => result.current.onMouseEnter?.());
      expect(result.current.isCollapsed).toBe(false);
      act(() => result.current.onMouseLeave?.());
      expect(result.current.isCollapsed).toBe(true);
      // Opening the overlay is not a change of mode.
      expect(handleBehaviorChange).not.toHaveBeenCalled();
    }
  );
});
