'use client';

import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

/**
 * How many round controls the phone bar's row can hold, at most `most`.
 *
 * Large text, page zoom and the side safe areas all shrink the room for the
 * row's fixed-size controls, so the row measures itself: one control's width
 * (Leave's), the gap and the space before Leave, against the width inside its
 * padding. The caller moves its least needed controls into More until
 * the rest fit, so Leave is never pushed off screen. Before the first
 * measurement, and where nothing has a size, every control fits.
 */
export function usePhoneBarRoom(
  row: RefObject<HTMLElement | null>,
  leave: RefObject<HTMLElement | null>,
  most: number,
  /** The phone layout is showing, so the row is mounted. */
  active: boolean
) {
  const [room, setRoom] = useState(most);
  // The control that had focus when the row last measured.
  const focusedAtMeasure = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const rowNode = row.current;
    const leaveNode = leave.current;
    if (!active || !rowNode || !leaveNode) return setRoom(most);
    const measure = () => {
      const style = getComputedStyle(rowNode);
      const width =
        rowNode.clientWidth -
        Number.parseFloat(style.paddingLeft || '0') -
        Number.parseFloat(style.paddingRight || '0');
      const control = leaveNode.getBoundingClientRect().width;
      if (width <= 0 || control <= 0) return setRoom(most);
      const gap = Number.parseFloat(style.columnGap || '0') || 0;
      const apart =
        Number.parseFloat(
          getComputedStyle(leaveNode).marginInlineStart || '0'
        ) || 0;
      let fits = most;
      while (fits > 3 && fits * control + (fits - 1) * gap + apart > width)
        fits -= 1;
      const focused = document.activeElement;
      focusedAtMeasure.current =
        focused instanceof HTMLElement && rowNode.contains(focused)
          ? focused
          : null;
      setRoom(fits);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(rowNode);
    observer.observe(leaveNode);
    return () => observer.disconnect();
  }, [row, leave, most, active]);
  // A control that moves into More while focused hands focus to More, so a
  // keyboard or screen reader user is not dropped at the top of the page.
  useLayoutEffect(() => {
    const rowNode = row.current;
    const focused = focusedAtMeasure.current;
    focusedAtMeasure.current = null;
    if (room >= most || !rowNode || !focused) return;
    if (document.activeElement !== focused) return;
    const moved = focused.closest('[data-phone-moved]');
    if (!moved || !rowNode.contains(moved)) return;
    rowNode.querySelector<HTMLElement>('[data-call-more-trigger]')?.focus();
  }, [room, most, row]);
  return room;
}
