'use client';

import { type RefObject, useLayoutEffect } from 'react';

/** The smallest space between two buttons, in px. */
const MIN_GAP = 4;

/**
 * The gap that leaves half a button at the trailing edge of a row that does
 * not fit, or null when every button fits.
 */
export function peekGap(room: number, item: number, count: number) {
  if (item <= 0 || count * item + (count - 1) * MIN_GAP <= room) return null;
  const whole = Math.max(1, Math.floor((room - item / 2) / (item + MIN_GAP)));
  return Math.max(MIN_GAP, (room - item / 2) / whole - item);
}

/**
 * Keeps it visible that a sideways-scrolling row of equal buttons has more:
 * `--row-gap` spaces them so one is cut in half at the edge, and
 * `data-more-before` and `data-more-after` mark the sides with something out
 * of sight, for the styles to fade.
 */
export function useScrollRow(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const mark = () => {
      const hidden = row.scrollWidth - row.clientWidth;
      const before = Math.abs(row.scrollLeft);
      row.toggleAttribute('data-more-before', before > 1);
      row.toggleAttribute('data-more-after', hidden - before > 1);
    };
    const fit = () => {
      const style = getComputedStyle(row);
      const start = Number.parseFloat(style.paddingInlineStart) || 0;
      const end = Number.parseFloat(style.paddingInlineEnd) || 0;
      // Layout sizes: the menu scales while it opens, which skews a box's own.
      const first = row.firstElementChild;
      const item = first instanceof HTMLElement ? first.offsetWidth : 0;
      const { childElementCount: count, clientWidth: width } = row;
      const fits = peekGap(width - start - end, item, count) === null;
      const gap = fits ? null : peekGap(width - start, item, count);
      if (gap === null) row.style.removeProperty('--row-gap');
      else row.style.setProperty('--row-gap', `${gap}px`);
      mark();
    };
    fit();
    row.addEventListener('scroll', mark, { passive: true });
    const sizes =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    sizes?.observe(row);
    const items = new MutationObserver(fit);
    items.observe(row, { childList: true });
    return () => {
      row.removeEventListener('scroll', mark);
      sizes?.disconnect();
      items.disconnect();
    };
  }, [ref]);
}
