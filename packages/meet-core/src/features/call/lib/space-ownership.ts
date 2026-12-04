/**
 * Elements that use Space themselves: text entry, native and ARIA controls,
 * and surfaces that mark themselves with `data-owns-space` (the whiteboard's
 * Space-drag pan, the quiz arena buzzer, the code editor).
 */
export const SPACE_OWNER_SELECTOR = [
  '[data-owns-space]',
  'input',
  'textarea',
  'select',
  'button',
  'a[href]',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="slider"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="menuitem"]',
].join(', ');

/** Whether a key event's target keeps Space for itself. */
export function isSpaceOwned(target: EventTarget | null) {
  const element =
    target && 'closest' in (target as Element) ? (target as Element) : null;
  return !!element?.closest(SPACE_OWNER_SELECTOR);
}

/** Whether a stage activity is open: activities keep keyboard shortcuts. */
export function isActivityOpen(root: ParentNode = document) {
  return !!root.querySelector('[data-activity-id]:not([inert])');
}
