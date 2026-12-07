import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../dialog';
import { Popover } from '../popover';
import { SIDEBAR_OVERLAY_HANDOFF_MS } from './sidebar-overlay-context';
import { Structure } from './structure';

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('Structure', () => {
  describe('hover overlay', () => {
    const renderHoverStructure = (
      isCollapsed: boolean,
      handlers: { onMouseEnter?: () => void; onMouseLeave?: () => void }
    ) => (
      <Structure
        isCollapsed={isCollapsed}
        overlayOnExpand
        setIsCollapsed={vi.fn()}
        sidebarContent={<span>Nav</span>}
        {...handlers}
      >
        <span>Page content</span>
      </Structure>
    );

    it('animates the expanded overlay closed before collapsing', () => {
      const onMouseLeave = vi.fn();
      const { container } = render(
        renderHoverStructure(false, { onMouseLeave })
      );
      const aside = container.querySelector('aside') as HTMLElement;

      fireEvent.mouseLeave(aside);
      expect(onMouseLeave).not.toHaveBeenCalled();
      expect(aside).toHaveAttribute('data-overlay-state', 'closing');

      const content = aside.querySelector(
        '.sidebar-overlay-content-out'
      ) as HTMLElement;
      expect(content).toHaveAttribute('data-sidebar-overlay-surface');
      // A nested animation ending does not close the panel early.
      fireEvent.animationEnd(content.firstElementChild as HTMLElement);
      expect(onMouseLeave).not.toHaveBeenCalled();

      fireEvent.animationEnd(content, {
        animationName: 'sidebar-overlay-fade-out',
      });
      expect(onMouseLeave).toHaveBeenCalledTimes(1);
      expect(aside).toHaveAttribute('data-overlay-state', 'open');
    });

    it('cancels the close when the pointer comes back', () => {
      const onMouseEnter = vi.fn();
      const onMouseLeave = vi.fn();
      const { container } = render(
        renderHoverStructure(false, { onMouseEnter, onMouseLeave })
      );
      const aside = container.querySelector('aside') as HTMLElement;

      fireEvent.mouseLeave(aside);
      fireEvent.mouseEnter(aside);
      fireEvent.animationEnd(
        aside.querySelector('[data-sidebar-overlay-surface]') as HTMLElement,
        { animationName: 'sidebar-overlay-fade-out' }
      );

      expect(onMouseEnter).toHaveBeenCalledTimes(1);
      expect(onMouseLeave).not.toHaveBeenCalled();
      expect(aside).toHaveAttribute('data-overlay-state', 'open');
    });

    it('collapses at once when reduced motion is preferred', () => {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          addEventListener: vi.fn(),
          matches: query.includes('prefers-reduced-motion'),
          removeEventListener: vi.fn(),
        }))
      );
      const onMouseLeave = vi.fn();
      const { container } = render(
        renderHoverStructure(false, { onMouseLeave })
      );

      fireEvent.mouseLeave(container.querySelector('aside') as HTMLElement);
      expect(onMouseLeave).toHaveBeenCalledTimes(1);
    });

    it('closes even if the animation never reports its end', () => {
      vi.useFakeTimers();
      try {
        const onMouseLeave = vi.fn();
        const { container } = render(
          renderHoverStructure(false, { onMouseLeave })
        );

        fireEvent.mouseLeave(container.querySelector('aside') as HTMLElement);
        act(() => {
          vi.advanceTimersByTime(300);
        });
        expect(onMouseLeave).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits for the last overlay and cancels a deferred close on re-entry', () => {
      const onMouseLeave = vi.fn();
      const renderOverlays = (popoverOpen: boolean, dialogOpen: boolean) => (
        <Structure
          isCollapsed={false}
          onMouseLeave={onMouseLeave}
          overlayOnExpand
          setIsCollapsed={vi.fn()}
          sidebarContent={
            <>
              <Popover open={popoverOpen} />
              <Dialog open={dialogOpen} />
            </>
          }
        >
          <span>Page content</span>
        </Structure>
      );
      vi.useFakeTimers();
      const settle = () =>
        act(() => vi.advanceTimersByTime(SIDEBAR_OVERLAY_HANDOFF_MS));
      try {
        const { rerender } = render(renderOverlays(true, true));
        const sidebar = screen.getByRole('complementary');
        fireEvent.mouseLeave(sidebar);
        rerender(renderOverlays(false, true));
        settle();
        expect(sidebar).toHaveAttribute('data-overlay-state', 'open');

        fireEvent.mouseEnter(sidebar);
        rerender(renderOverlays(false, false));
        settle();
        expect(sidebar).toHaveAttribute('data-overlay-state', 'open');
        expect(onMouseLeave).not.toHaveBeenCalled();

        fireEvent.mouseLeave(sidebar);
        expect(sidebar).toHaveAttribute('data-overlay-state', 'closing');
        fireEvent.animationEnd(sidebar);
        expect(onMouseLeave).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps the sidebar pinned through a hand-off between two overlays', () => {
      const renderOverlays = (menuOpen: boolean, popoverOpen: boolean) => (
        <Structure
          isCollapsed={false}
          onMouseLeave={vi.fn()}
          overlayOnExpand
          setIsCollapsed={vi.fn()}
          sidebarContent={
            <>
              <Popover open={menuOpen} />
              <Dialog open={popoverOpen} />
            </>
          }
        >
          <span>Page content</span>
        </Structure>
      );
      vi.useFakeTimers();
      try {
        const { rerender } = render(renderOverlays(true, false));
        const sidebar = screen.getByRole('complementary');
        fireEvent.mouseLeave(sidebar);
        // The first overlay closes a moment before the next one mounts.
        rerender(renderOverlays(false, false));
        act(() => vi.advanceTimersByTime(SIDEBAR_OVERLAY_HANDOFF_MS / 2));
        expect(sidebar).toHaveAttribute('data-overlay-state', 'open');
        rerender(renderOverlays(false, true));
        act(() => vi.advanceTimersByTime(SIDEBAR_OVERLAY_HANDOFF_MS));
        expect(sidebar).toHaveAttribute('data-overlay-state', 'open');
        rerender(renderOverlays(false, false));
        act(() => vi.advanceTimersByTime(SIDEBAR_OVERLAY_HANDOFF_MS));
        expect(sidebar).toHaveAttribute('data-overlay-state', 'closing');
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
