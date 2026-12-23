'use client';

import {
  SIDEBAR_EXPANDED_MAX_PX,
  SIDEBAR_EXPANDED_MIN_PX,
} from '@tuturuuu/utils/sidebar-layout-preference';
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';

const KEY_STEP_PX = 16;

interface SidebarResizeHandleProps {
  controls: string;
  label?: string;
  /** Follows the pointer; nothing is saved yet. */
  onDrag: (width: number) => void;
  /** Saves the width; null restores the app's default. */
  onSave: (width: number | null) => void;
}

function sidebarWidth(handle: HTMLElement) {
  const sidebar = handle.closest('[data-slot="app-sidebar"]');
  return Math.round(sidebar?.getBoundingClientRect().width ?? 0);
}

/**
 * The sidebar's inner edge in the desktop app: drag it or use the arrow keys,
 * double-click or press Enter for the default width.
 */
export function SidebarResizeHandle({
  controls,
  label,
  onDrag,
  onSave,
}: SidebarResizeHandleProps) {
  const drag = useRef<{ from: number; width: number; x: number } | null>(null);
  // What the page really shows, which a small window can hold below the choice.
  const [shown, setShown] = useState<{ max: number; now: number }>();
  const measure = (handle: HTMLElement) =>
    setShown({
      // Never more than half the window (desktop-shell.css).
      max: Math.min(SIDEBAR_EXPANDED_MAX_PX, Math.floor(window.innerWidth / 2)),
      now: sidebarWidth(handle),
    });
  const save = (handle: HTMLElement, width: number | null) => {
    onSave(width);
    requestAnimationFrame(() => measure(handle));
  };

  const move = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current) return;
    current.width = current.from + event.clientX - current.x;
    onDrag(current.width);
  };
  const stop = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    // A click without a move is not a choice.
    if (current.width !== current.from)
      save(event.currentTarget, current.width);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const from = sidebarWidth(event.currentTarget);
    const next = {
      ArrowLeft: from - KEY_STEP_PX,
      ArrowRight: from + KEY_STEP_PX,
      Home: SIDEBAR_EXPANDED_MIN_PX,
      End: SIDEBAR_EXPANDED_MAX_PX,
      Enter: null,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    save(event.currentTarget, next);
  };

  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a focusable splitter with keyboard range controls, not a rule
      role="separator"
      tabIndex={0}
      aria-controls={controls}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_EXPANDED_MIN_PX}
      aria-valuemax={shown?.max ?? SIDEBAR_EXPANDED_MAX_PX}
      aria-valuenow={shown?.now}
      data-slot="sidebar-resize-handle"
      className="absolute inset-y-0 right-0 z-[5] hidden w-1.5 cursor-col-resize touch-none select-none outline-none transition-colors hover:bg-primary/20 focus-visible:bg-primary/60 active:bg-primary/40 md:block"
      ref={(handle) => {
        if (handle && shown === undefined) measure(handle);
      }}
      onDoubleClick={(event) => save(event.currentTarget, null)}
      onFocus={(event) => measure(event.currentTarget)}
      onKeyDown={onKeyDown}
      onLostPointerCapture={stop}
      onPointerCancel={stop}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const from = sidebarWidth(event.currentTarget);
        drag.current = { from, width: from, x: event.clientX };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={stop}
    />
  );
}
