/**
 * Where focus goes when a dialog closes: its own trigger while that trigger
 * is on screen, else the call bar's More button. Below some widths a dialog
 * opens from More while its trigger is hidden or wrapped out of sight.
 */
export function focusAfterClose(trigger: HTMLElement | null) {
  if (trigger && isShown(trigger)) return trigger;
  // A close that lands after the page is gone has nowhere else to go.
  const page = trigger?.ownerDocument ?? globalThis.document;
  return (
    page?.querySelector<HTMLElement>('[data-call-more-trigger]') ?? trigger
  );
}

/** Laid out, visible and not inert, so focus can land on it. */
export function isShown(element: HTMLElement) {
  if (!element.getClientRects().length || element.closest('[inert]'))
    return false;
  return typeof element.checkVisibility === 'function'
    ? element.checkVisibility({ visibilityProperty: true })
    : true;
}

/** A dialog's `onCloseAutoFocus` that falls back to More; see `focusAfterClose`. */
export function returnFocusToVisible(
  event: Event,
  trigger: HTMLElement | null
) {
  const target = focusAfterClose(trigger);
  if (!target || target === trigger) return;
  event.preventDefault();
  target.focus();
}
