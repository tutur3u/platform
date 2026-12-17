/**
 * Where focus goes when a dialog closes: its own trigger while that trigger
 * is on screen, else the call bar's More button. Below some widths a dialog
 * opens from More while its trigger is hidden or wrapped out of sight.
 */
export function focusAfterClose(trigger: HTMLElement | null) {
  if (trigger?.getClientRects().length && !trigger.closest('[inert]'))
    return trigger;
  return (
    document.querySelector<HTMLElement>('[data-call-more-trigger]') ?? trigger
  );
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
