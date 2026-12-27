/** Somebody writes there, so the sign is one like any other. */
const WRITES = 'input, textarea, [contenteditable]';
const OPEN = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  // A list may be open while its button still has the keyboard.
  '[role="combobox"][aria-expanded="true"]',
  '[aria-haspopup][aria-expanded="true"]',
].join();

/** Whether "/" typed here goes to the search of Settings, which is `settings`. */
export const leadsToSearch = (typedIn: Element, settings: Element): boolean =>
  !typedIn.closest(WRITES) && typedIn.closest(OPEN) === settings;
