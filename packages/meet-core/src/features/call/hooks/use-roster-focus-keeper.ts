'use client';
import { type FocusEvent, useLayoutEffect, useRef } from 'react';

const ROW = '[data-roving-row], [data-away-row]';
/** Every row's focus target, in order: in-call rows, then away rows' buttons. */
export const ROSTER_ROW_TARGETS = '[data-roving-row], [data-away-row] button';
const TARGETS = ROSTER_ROW_TARGETS;

/**
 * Where focus goes when a roster row is about to leave: the row now in its
 * place, else the selected filter chip, else the search field.
 */
export function rosterFocusTarget(
  root: ParentNode | null | undefined,
  index = 0
): HTMLElement | null {
  const rows = [...(root?.querySelectorAll<HTMLElement>(TARGETS) ?? [])];
  return (
    rows[Math.min(index, rows.length - 1)] ??
    root?.querySelector<HTMLElement>(
      '[data-attendees-filter] [data-state="on"]'
    ) ??
    root?.querySelector<HTMLElement>('input[type="search"]') ??
    null
  );
}

/**
 * Keeps keyboard focus in the attendee list when the focused row leaves it
 * after the room confirms a change, such as Stop trusting under the Trusted
 * filter. Focus that moved elsewhere on purpose is left alone.
 */
export function useRosterFocusKeeper() {
  const root = useRef<HTMLDivElement | null>(null);
  const last = useRef<{ element: HTMLElement; index: number } | null>(null);

  useLayoutEffect(() => {
    const lost = last.current;
    if (!lost || lost.element.isConnected) return;
    last.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    rosterFocusTarget(root.current, lost.index)?.focus();
  });

  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const element = event.target as HTMLElement;
    // Focus in a row's portaled menu still belongs to that row: if the room
    // removes the row while its menu is open, the menu goes with it.
    if (!root.current?.contains(element)) return;
    const row = element.closest<HTMLElement>(ROW);
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(ROW) ?? [])];
    const index = row ? rows.indexOf(row) : -1;
    last.current = index >= 0 ? { element, index } : null;
  };

  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (event.relatedTarget) return;
    // A row removed while focused is disconnected by now; anything still on
    // the page lost focus because the person moved it.
    const element = event.target as HTMLElement;
    setTimeout(() => {
      if (last.current?.element === element && element.isConnected)
        last.current = null;
    }, 0);
  };

  return { root, onFocus, onBlur };
}
