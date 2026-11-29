'use client';

import { type RefObject, useEffect } from 'react';

/** Overlaps up to this are sub-pixel rounding, not a covering keyboard. */
export const KEYBOARD_OVERLAP_MIN_PX = 2;

/**
 * Pixels of `node` hidden below the visible viewport bottom. The visual
 * viewport shrinks when an on-screen keyboard opens while the layout
 * viewport (and anything sized from `dvh`) keeps its height.
 */
export function measureKeyboardOverlap(
  node: Element,
  viewport: Pick<VisualViewport, 'height' | 'offsetTop'>
) {
  const visibleBottom = viewport.offsetTop + viewport.height;
  const overlap = node.getBoundingClientRect().bottom - visibleBottom;
  return overlap > KEYBOARD_OVERLAP_MIN_PX ? overlap : 0;
}

/**
 * Keeps a focused composer above the on-screen keyboard. When the visual
 * viewport changes while focus is inside `ref`, the composer is scrolled
 * back into view if the keyboard covers it.
 */
export function useMiraKeyboardAvoidance(
  ref: RefObject<HTMLElement | null> | undefined
) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const node = ref?.current;
    if (!viewport || !node) return;

    let frame: number | null = null;
    const check = () => {
      frame = null;
      if (!node.contains(document.activeElement)) return;
      if (measureKeyboardOverlap(node, viewport) === 0) return;
      node.scrollIntoView({ block: 'end', inline: 'nearest' });
    };
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(check);
    };

    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    node.addEventListener('focusin', schedule);
    return () => {
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      node.removeEventListener('focusin', schedule);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [ref]);
}
