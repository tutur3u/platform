import '@testing-library/jest-dom';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import { useSettingsDialogFocusReturn } from '../../../hooks/use-settings-dialog-focus-return';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../dialog';
import { FOCUS_MODALITY_ATTRIBUTE } from './focus-modality';
import {
  SIDEBAR_OVERLAY_HANDOFF_MS,
  SidebarOverlayContext,
  useSidebarOverlayOpenChange,
} from './sidebar-overlay-context';
import { Structure } from './structure';
import { useSidebarOverlayClose } from './use-sidebar-overlay-close';

const stubMatchMedia = (reducedMotion = false) =>
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      matches: reducedMotion && query.includes('prefers-reduced-motion'),
      removeEventListener: vi.fn(),
    }))
  );

const setModality = (modality: 'keyboard' | 'pointer' | null) => {
  if (modality) {
    document.documentElement.setAttribute(FOCUS_MODALITY_ATTRIBUTE, modality);
  } else {
    document.documentElement.removeAttribute(FOCUS_MODALITY_ATTRIBUTE);
  }
};

/** A shell that owns the collapse state, as every real shell does. */
function MinimalShell({
  dialogOpen = false,
  onOpen,
  onClose,
}: {
  dialogOpen?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
}) {
  const [isCollapsed, setIsCollapsed] = useState(true);
  return (
    <Structure
      actions={<button type="button">Account</button>}
      isCollapsed={isCollapsed}
      minimalLogo={<span>Logo</span>}
      mobileHeader={<span>Mobile header</span>}
      onMouseEnter={() => {
        onOpen?.();
        setIsCollapsed(false);
      }}
      onMouseLeave={() => {
        onClose?.();
        setIsCollapsed(true);
      }}
      overlayOnExpand
      setIsCollapsed={setIsCollapsed}
      sidebarContent={
        <>
          <a href="/tasks">Tasks</a>
          <button type="button">Search</button>
          <Dialog open={dialogOpen} />
        </>
      }
      sidebarHeader={<a href="/home">Brand</a>}
      sidebarLabels={{ open: 'Open sidebar', close: 'Close sidebar' }}
      sidebarMinimal
    >
      <button type="button">Page action</button>
    </Structure>
  );
}

const sidebar = () => screen.getByRole('complementary');
const trigger = () =>
  sidebar().querySelector('[data-sidebar-reveal-trigger]') as HTMLElement;
const isOpen = () => sidebar().getAttribute('data-overlay-state') === 'open';
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
/** Runs the close delay, then reports the end of the conceal animation. */
const finishClosing = () => {
  advance(240);
  const surface = sidebar().querySelector('[data-sidebar-overlay-surface]');
  if (surface) fireEvent.animationEnd(surface);
};
const focusByKeyboard = (element: HTMLElement) => {
  setModality('keyboard');
  act(() => element.focus());
};

beforeEach(() => {
  stubMatchMedia();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setModality(null);
});

describe('Structure in minimal mode', () => {
  it('opens on hover only once the pointer rests', () => {
    const onOpen = vi.fn();
    render(<MinimalShell onOpen={onOpen} />);

    fireEvent.mouseEnter(sidebar());
    advance(100);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.mouseLeave(sidebar());
    advance(500);
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.mouseEnter(sidebar());
    advance(120);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(true);
    expect(screen.getByText('Tasks')).toBeInTheDocument();
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(trigger()).toHaveAttribute(
      'aria-controls',
      sidebar().querySelector('[data-sidebar-overlay-surface]')?.id
    );
  });

  it('waits before closing and stays open when the pointer returns', () => {
    const onClose = vi.fn();
    render(<MinimalShell onClose={onClose} />);
    fireEvent.mouseEnter(sidebar());
    advance(120);

    fireEvent.mouseLeave(sidebar());
    advance(200);
    expect(sidebar()).toHaveAttribute('data-overlay-state', 'open');
    fireEvent.mouseEnter(sidebar());
    advance(1000);
    expect(onClose).not.toHaveBeenCalled();
    expect(isOpen()).toBe(true);

    fireEvent.mouseLeave(sidebar());
    advance(240);
    expect(sidebar()).toHaveAttribute('data-overlay-state', 'closing');
    expect(
      sidebar().querySelector('[data-sidebar-overlay-surface]')
    ).toHaveClass('sidebar-minimal-conceal');
    finishClosing();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Tasks')).not.toBeInTheDocument();
  });

  it('closes without an animation when reduced motion is preferred', () => {
    stubMatchMedia(true);
    const onClose = vi.fn();
    render(<MinimalShell onClose={onClose} />);
    fireEvent.mouseEnter(sidebar());
    advance(120);

    fireEvent.mouseLeave(sidebar());
    advance(240);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Tasks')).not.toBeInTheDocument();
  });

  it('opens at once on keyboard focus and leaves focus on the logo', () => {
    render(<MinimalShell />);

    focusByKeyboard(trigger());

    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(trigger());
    expect(
      sidebar().querySelector('[data-sidebar-overlay-surface]')?.className
    ).toContain(
      'group-has-[[data-sidebar-reveal-trigger]:focus-visible:not([data-focus-modality=pointer]_*)]:ring-2'
    );
  });

  it('returns keyboard focus from Settings without reopening the overlay', () => {
    render(<MinimalShell />);
    const { result, rerender } = renderHook(
      ({ open }) => useSettingsDialogFocusReturn(open),
      { initialProps: { open: false } }
    );
    result.current.rememberFocus(trigger());
    rerender({ open: true });
    setModality('keyboard');
    rerender({ open: false });

    act(() => result.current.restoreFocus(new Event('closeAutoFocus')));
    advance(32);

    expect(document.activeElement).toBe(trigger());
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(fireEvent.keyDown(trigger(), { key: 'Tab' })).toBe(true);
  });

  it('does not open when a click or tap focuses the logo', () => {
    render(<MinimalShell />);

    setModality('pointer');
    act(() => trigger().focus());

    expect(isOpen()).toBe(false);
  });

  it('keeps Tab inside the open panel', () => {
    render(<MinimalShell />);
    focusByKeyboard(trigger());
    const account = screen.getByRole('button', { name: 'Account' });

    act(() => account.focus());
    fireEvent.keyDown(account, { key: 'Tab' });
    expect(document.activeElement).toBe(trigger());

    fireEvent.keyDown(trigger(), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(account);

    // Tab between two controls inside is left to the browser.
    const search = screen.getByRole('button', { name: 'Search' });
    act(() => search.focus());
    expect(fireEvent.keyDown(search, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(search);
  });

  it('closes on Escape and returns focus to the logo without reopening', () => {
    const onOpen = vi.fn();
    render(<MinimalShell onOpen={onOpen} />);
    focusByKeyboard(trigger());
    act(() => screen.getByRole('link', { name: 'Tasks' }).focus());

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger());
    expect(sidebar()).toHaveAttribute('data-overlay-state', 'closing');
    expect(
      sidebar().querySelector('[data-sidebar-overlay-surface]')
    ).toHaveAttribute('inert');
    expect(fireEvent.keyDown(trigger(), { key: 'Tab', shiftKey: true })).toBe(
      true
    );
    expect(document.activeElement).toBe(trigger());
    finishClosing();

    expect(isOpen()).toBe(false);
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(onOpen).toHaveBeenCalledTimes(1);
    advance(1000);
    expect(isOpen()).toBe(false);
  });

  it('closes when keyboard focus leaves for the page', () => {
    render(<MinimalShell />);
    focusByKeyboard(trigger());

    act(() => screen.getByRole('button', { name: 'Page action' }).focus());
    finishClosing();

    expect(isOpen()).toBe(false);
  });

  it('leaves Escape to a dialog opened from the sidebar', () => {
    const onClose = vi.fn();
    const { rerender } = render(<MinimalShell onClose={onClose} />);
    focusByKeyboard(trigger());
    rerender(<MinimalShell dialogOpen onClose={onClose} />);

    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    finishClosing();

    expect(onClose).not.toHaveBeenCalled();
    expect(isOpen()).toBe(true);
  });

  it('moves focus to the logo when pointer focus returns before the panel closes', () => {
    const { rerender } = render(<MinimalShell dialogOpen />);
    fireEvent.mouseEnter(sidebar());
    advance(120);
    setModality('pointer');
    fireEvent.mouseLeave(sidebar());

    rerender(<MinimalShell dialogOpen={false} />);
    const account = screen.getByRole('button', { name: 'Account' });
    act(() => account.focus());
    expect(document.activeElement).toBe(account);

    advance(SIDEBAR_OVERLAY_HANDOFF_MS);
    advance(240);
    expect(sidebar()).toHaveAttribute('data-overlay-state', 'closing');
    expect(document.activeElement).toBe(trigger());
    finishClosing();
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens on a tap and closes on a press outside', () => {
    const onOpen = vi.fn();
    render(<MinimalShell onOpen={onOpen} />);

    // A tap reports a hover first; it must not also open on a timer.
    const touch = new Event('pointerenter');
    Object.defineProperty(touch, 'pointerType', { value: 'touch' });
    act(() => {
      sidebar().dispatchEvent(touch);
    });
    fireEvent.mouseEnter(sidebar());
    setModality('pointer');
    fireEvent.click(trigger());
    expect(isOpen()).toBe(true);
    advance(500);
    expect(onOpen).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(screen.getByRole('link', { name: 'Tasks' }));
    expect(sidebar()).toHaveAttribute('data-overlay-state', 'open');

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Page action' }));
    expect(sidebar()).toHaveAttribute('data-overlay-state', 'closing');
    finishClosing();
    expect(isOpen()).toBe(false);
  });

  it('closes after a tapped destination but not under a hovering pointer', () => {
    render(<MinimalShell />);
    fireEvent.click(trigger());
    const tasks = screen.getByRole('link', { name: 'Tasks' });
    tasks.addEventListener('click', (event) => event.preventDefault());

    fireEvent.click(tasks);
    expect(sidebar()).toHaveAttribute('data-overlay-state', 'closing');
    finishClosing();
    expect(isOpen()).toBe(false);

    fireEvent.mouseEnter(sidebar());
    advance(120);
    const hovered = screen.getByRole('link', { name: 'Tasks' });
    hovered.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(hovered);
    advance(1000);
    expect(isOpen()).toBe(true);
  });

  it('toggles from the logo by keyboard', () => {
    render(<MinimalShell />);
    focusByKeyboard(trigger());

    fireEvent.click(trigger());
    finishClosing();
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger());

    fireEvent.click(trigger());
    expect(isOpen()).toBe(true);
    expect(trigger()).toHaveAccessibleName('Close sidebar');
  });

  it('cancels overlay handoff timers on unmount so no setState touches window after jsdom teardown', () => {
    function OverlayConsumer({ open }: { open: boolean }) {
      useSidebarOverlayOpenChange({ open });
      return null;
    }
    function OverlayHost({ open }: { open: boolean }) {
      const overlay = useSidebarOverlayClose({
        enabled: true,
        isCollapsed: false,
        externalOverlayOpen: false,
      });
      return (
        <SidebarOverlayContext value={overlay.registerOverlay}>
          <OverlayConsumer open={open} />
        </SidebarOverlayContext>
      );
    }

    const runWithDeletedWindow = (fn: () => void) => {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
      Reflect.deleteProperty(globalThis, 'window');
      try {
        fn();
      } finally {
        if (descriptor) {
          Object.defineProperty(globalThis, 'window', descriptor);
        }
      }
    };

    // Case 1: unmount while overlay is still open (matches structure-minimal cleanup order).
    const openCase = render(<OverlayHost open />);
    openCase.unmount();
    expect(vi.getTimerCount()).toBe(0);
    runWithDeletedWindow(() => {
      expect(() => {
        vi.advanceTimersByTime(SIDEBAR_OVERLAY_HANDOFF_MS * 2);
      }).not.toThrow();
    });

    // Case 2: overlay closes (scheduling the 400ms handoff), then host unmounts before it fires.
    const closingCase = render(<OverlayHost open />);
    closingCase.rerender(<OverlayHost open={false} />);
    expect(vi.getTimerCount()).toBe(1);
    closingCase.unmount();
    expect(vi.getTimerCount()).toBe(0);
    runWithDeletedWindow(() => {
      expect(() => {
        vi.advanceTimersByTime(SIDEBAR_OVERLAY_HANDOFF_MS * 2);
      }).not.toThrow();
    });
  });

  it('unpins cleanly after an overlay mounted open at StrictMode mount closes', () => {
    const onLeave = vi.fn();
    function OverlayConsumer({ open }: { open: boolean }) {
      useSidebarOverlayOpenChange({ open });
      return null;
    }
    function StrictOverlayHost({ open }: { open: boolean }) {
      const overlay = useSidebarOverlayClose({
        enabled: true,
        isCollapsed: false,
        externalOverlayOpen: false,
        onMouseLeave: onLeave,
      });
      return (
        <SidebarOverlayContext value={overlay.registerOverlay}>
          <div
            data-closing={String(overlay.isClosing)}
            ref={overlay.panelRef}
          />
          <OverlayConsumer open={open} />
        </SidebarOverlayContext>
      );
    }

    const { rerender, container } = render(
      <StrictMode>
        <StrictOverlayHost open />
      </StrictMode>
    );
    const panel = container.firstElementChild as HTMLElement;
    fireEvent.mouseEnter(panel);
    fireEvent.mouseLeave(panel);
    // Still pinned while the overlay is open.
    advance(SIDEBAR_OVERLAY_HANDOFF_MS * 2);
    expect(onLeave).not.toHaveBeenCalled();

    // Closing the overlay must release the pin after the handoff grace.
    rerender(
      <StrictMode>
        <StrictOverlayHost open={false} />
      </StrictMode>
    );
    advance(SIDEBAR_OVERLAY_HANDOFF_MS);
    advance(300);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('does not throw after MinimalShell unmounts with an open dialog and window is torn down', () => {
    const { rerender, unmount } = render(<MinimalShell />);
    focusByKeyboard(trigger());
    rerender(<MinimalShell dialogOpen />);

    unmount();
    // Flush any 0ms Radix focus-scope cleanup while the DOM still exists so
    // only the 400ms sidebar overlay handoff window is tested after teardown.
    vi.advanceTimersByTime(0);

    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'window');
    try {
      expect(() => {
        vi.advanceTimersByTime(SIDEBAR_OVERLAY_HANDOFF_MS * 2);
      }).not.toThrow();
    } finally {
      if (descriptor) {
        Object.defineProperty(globalThis, 'window', descriptor);
      }
    }
  });
});
