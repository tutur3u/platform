/** Opens a popover from a menu item, anchored to the menu's own button. */
export type MailMenuPlacement = {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** Focuses the menu's button, which stands in for the popover's trigger. */
  returnFocus: () => void;
};

/**
 * Returns the focus when the popover closes, unless a click already moved it
 * elsewhere. An anchored popover has no trigger of its own to return to.
 */
export function returnMenuFocus(placement: MailMenuPlacement | undefined) {
  if (!placement) return undefined;
  return (event: Event) => {
    event.preventDefault();
    const { activeElement, body } = document;
    if (!activeElement || activeElement === body) placement.returnFocus();
  };
}
