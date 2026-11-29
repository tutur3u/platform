'use client';
import { type KeyboardEvent, useCallback, useRef, useState } from 'react';

const ROW = 'data-roving-row';

/**
 * One tab stop for a list of rows: arrow keys, Home and End move focus
 * between rows, and Enter or Space activates the focused row. Focus inside a
 * row (its actions button after a menu closes) still counts as that row.
 */
export function useRovingRows(
  keys: readonly string[],
  onActivate: (key: string) => void
) {
  const [active, setActive] = useState<string | null>(null);
  const container = useRef<HTMLElement | null>(null);
  const activate = useRef(onActivate);
  activate.current = onActivate;

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>(`[${ROW}]`);
    if (!row || !container.current?.contains(row)) return;
    const rows = [
      ...container.current.querySelectorAll<HTMLElement>(`[${ROW}]`),
    ];
    const index = rows.indexOf(row);
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowDown':
        next = Math.min(index + 1, rows.length - 1);
        break;
      case 'ArrowUp':
        next = Math.max(index - 1, 0);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = rows.length - 1;
        break;
      case 'Enter':
      case ' ':
        // Keys on the row's own controls keep their native behavior.
        if (target !== row) return;
        event.preventDefault();
        activate.current(row.getAttribute(ROW) ?? '');
        return;
      default:
        return;
    }
    event.preventDefault();
    rows[next]?.focus();
  }, []);

  // A row that left the list hands its tab stop to the first row.
  const current = active !== null && keys.includes(active) ? active : keys[0];
  const rowProps = useCallback(
    (key: string) => ({
      [ROW]: key,
      tabIndex: current === key ? 0 : -1,
      onFocus: () => setActive(key),
    }),
    [current]
  );

  return { container, onKeyDown, rowProps };
}
