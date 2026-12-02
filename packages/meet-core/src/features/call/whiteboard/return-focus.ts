/**
 * Dialog content props that hand focus back when the dialog is dismissed.
 * The board dialogs open from plain buttons, not a `DialogTrigger`, so the
 * dialog has no trigger of its own; `target` names the button to return to,
 * which callers record from the click that opened the dialog. When it is no
 * longer on the page (the dialog's action replaced the list), focus falls
 * back as usual.
 */
export function returnFocusTo(target: () => HTMLElement | null) {
  return {
    onCloseAutoFocus: (event: Event) => {
      const next = target();
      if (!next?.isConnected) return;
      event.preventDefault();
      next.focus();
    },
  };
}
