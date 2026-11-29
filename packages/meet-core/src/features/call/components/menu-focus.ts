import type { KeyboardEvent } from 'react';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Arrow-key movement between the visible rows of a popover menu: Up and Down
 * step (wrapping), Home and End jump. Tab still moves in document order.
 */
export function moveMenuFocus(event: KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const target = event.target as HTMLElement;
  // Text fields and sliders keep their own arrow keys.
  if (target.closest('input, textarea, [role="slider"]')) return;
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)
  ).filter(
    (item) => !item.closest('[hidden]') && item.getClientRects().length > 0
  );
  if (!items.length) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : event.key === 'ArrowDown'
          ? (index + 1) % items.length
          : (index - 1 + items.length) % items.length;
  items[next]?.focus();
}
