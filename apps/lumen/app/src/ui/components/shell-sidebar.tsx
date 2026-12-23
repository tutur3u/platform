import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import './sidebar-motion.css';
import { useI18n } from '../i18n';
import { isMac } from './sidebar-parts';
import {
  persistSidebarLayout,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SIDEBAR_RAIL,
  setSidebarLayout,
  sidebarForDrag,
  sidebarForKey,
  type SidebarLayout,
  useSidebarLayout,
  toggleSidebar,
} from '../lib/sidebar-layout';

// The project list is portaled outside the frame. Keep its pointer and focus transitions inside the peek.
function inFloating(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('[data-sidebar-floating]');
}

const OPEN_DELAY = 75;
const CLOSE_DELAY = 175;

/**
 * The desktop sidebar frame shared by every page: a resizable panel, an icon rail when collapsed,
 * and in hover mode the full panel over the page while the pointer or focus is on the rail.
 * `render(compact)` draws the contents, so Chat and the app navigation share one frame.
 */
export function ShellSidebar({
  render,
  peek,
  onPeekChange,
}: {
  render: (compact: boolean) => ReactNode;
  /** The full panel shown over the page from the rail. */
  peek: boolean;
  onPeekChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { mode, width } = useSidebarLayout();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; layout: SidebarLayout } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frame = useRef<HTMLElement>(null);
  const rail = mode !== 'expanded';
  const open = rail && peek;

  // The rail keeps its layout slot. The full panel is clipped over the page,
  // so labels never wrap and the page never reflows while peeking.
  const schedule = (next: boolean, delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!next && frame.current?.querySelector(':focus-visible')) return;
      if (!next && document.querySelector('[data-sidebar-floating][data-state="open"]')) return;
      onPeekChange(next);
    }, delay);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (!inFloating(event.target) && frame.current && !frame.current.contains(event.target as Node)) onPeekChange(false);
    };
    // Escape closes the panel even when focus is on the page, as after a hover.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || inFloating(event.target) || event.key !== 'Escape' || frame.current?.contains(document.activeElement)) return;
      clearTimeout(timer.current);
      onPeekChange(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, onPeekChange]);
  useEffect(() => {
    if (!rail || mode === 'collapsed') onPeekChange(false);
  }, [rail, mode, onPeekChange]);
  const focusPeek = useRef(false);
  const focusOrigin = useRef<HTMLElement | null>(null);
  const quiet = useRef(false);
  useEffect(() => {
    if (!open || !focusPeek.current) return;
    focusPeek.current = false;
    // Keyboard focus that opened the panel moves into it; the rail underneath is inert.
    const peekPanel = frame.current?.querySelector('[data-sidebar-peek]');
    if (peekPanel?.contains(document.activeElement)) return;
    const controls = [...(peekPanel?.querySelectorAll<HTMLElement>('a[href], button:enabled, input:enabled') ?? [])];
    const opener = focusOrigin.current;
    const attribute = opener?.hasAttribute('data-sidebar-action') ? 'data-sidebar-action'
      : opener?.hasAttribute('href') ? 'href' : 'aria-label';
    const identity = opener?.getAttribute(attribute);
    const target = controls.find((control) => identity && control.getAttribute(attribute) === identity)
      ?? controls[0];
    target?.focus({ preventScroll: true });
  }, [open]);

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ focusVisible: false } as FocusOptions);
    drag.current = { x: event.clientX, layout: { mode, width } };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveResize = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    // Full screen started meanwhile: the sidebar stays as wide as it was then.
    if (event.currentTarget.closest('[inert]')) return endResize();
    setSidebarLayout(sidebarForDrag(drag.current.layout, event.clientX - drag.current.x), false);
  };
  const endResize = () => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    persistSidebarLayout();
  };
  const keyResize = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = sidebarForKey({ mode, width }, event.key, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    setSidebarLayout(next);
  };
  const hover = mode === 'hover';

  return (
    <aside
      ref={frame}
      // Its own layer, so that no part of it, the edge included, lies over full screen (45) or a dialog (50).
      className={`relative z-40 hidden shrink-0 border-sidebar-border border-r bg-sidebar md:block ${dragging ? '' : 'motion-safe:transition-[width] motion-safe:duration-200'}`}
      style={{ width: rail ? SIDEBAR_RAIL : width }}
      data-sidebar-mode={mode}
      onPointerEnter={hover ? (event) => {
        if (event.pointerType === 'touch') return;
        clearTimeout(timer.current);
        if (!open) schedule(true, OPEN_DELAY);
      } : undefined}
      onPointerLeave={hover ? (event) => {
        clearTimeout(timer.current);
        if (open && !inFloating(event.relatedTarget)) schedule(false, CLOSE_DELAY);
      } : undefined}
      onFocus={
        hover
          ? (event) => {
              if (quiet.current) {
                quiet.current = false;
                return;
              }
              if (open || !(event.target as Element).closest('[data-sidebar-rail]') || !event.target.matches(':focus-visible')) return;
              clearTimeout(timer.current);
              focusOrigin.current = event.target;
              focusPeek.current = true;
              onPeekChange(true);
            }
          : undefined
      }
      onBlur={(event) => {
        if (inFloating(event.relatedTarget)) return;
        if (open && !event.currentTarget.contains(event.relatedTarget as Node | null) && event.relatedTarget) onPeekChange(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open || inFloating(event.target)) return;
        // A focused button's tooltip can consume Escape in the capture phase.
        // Close the peek with it, while leaving portaled controls and editors alone.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (event.defaultPrevented && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)) return;
        event.stopPropagation();
        clearTimeout(timer.current);
        onPeekChange(false);
        // The panel over the page closes and focus returns to the rail without reopening it.
        setTimeout(() => {
          const railPanel = frame.current?.querySelector('[data-sidebar-rail]');
          const opener = focusOrigin.current;
          const target = opener && railPanel?.contains(opener)
            ? opener
            : railPanel?.querySelector<HTMLElement>('a[href], button');
          focusOrigin.current = null;
          quiet.current = true;
          target?.focus({ preventScroll: true });
          quiet.current = false;
        }, 0);
      }}
    >
      {rail ? (
        <div data-sidebar-rail="" className="h-full" inert={open ? true : undefined}>
          {render(true)}
        </div>
      ) : (
        <div className="h-full overflow-clip">{render(false)}</div>
      )}
      {(hover || open) && (
        <div
          data-sidebar-peek=""
          data-open={open}
          inert={!open}
          aria-hidden={!open}
          data-dragging={dragging || undefined}
          className="absolute inset-y-0 left-0 z-40 overflow-clip border-sidebar-border border-r bg-sidebar"
          style={{ width: open ? width : SIDEBAR_RAIL }}
        >
          <div className="h-full" style={{ width: width - 1 }}>{render(false)}</div>
        </div>
      )}
      {(!hover || open) && (
        // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for a resizable splitter.
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t('sidebar.resize')}
          aria-valuemin={hover ? SIDEBAR_MIN : SIDEBAR_RAIL}
          aria-valuemax={SIDEBAR_MAX}
          aria-valuenow={mode === 'collapsed' ? SIDEBAR_RAIL : width}
          aria-valuetext={mode === 'collapsed' ? t('sidebar.mode.collapsed') : `${width} px`}
          aria-keyshortcuts="Meta+B Control+B"
          title={`${t('sidebar.resize')} · ${t(mode === 'expanded' ? 'sidebar.collapse' : 'sidebar.expand')} (${isMac() ? '⌘B' : 'Ctrl B'})`}
          className="group absolute inset-y-0 z-50 w-3 cursor-col-resize touch-none outline-none"
          style={{ left: (mode === 'collapsed' ? SIDEBAR_RAIL : width) - 7 }}
          onPointerDown={startResize}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onLostPointerCapture={endResize}
          onKeyDown={keyResize}
          onDoubleClick={toggleSidebar}
        >
          <span
            className={`mx-auto block h-full w-0.5 transition-colors group-hover:bg-ring group-focus-visible:bg-ring ${dragging ? 'bg-ring' : 'bg-transparent'}`}
            aria-hidden="true"
          />
        </div>
      )}
    </aside>
  );
}
