import { type RefObject, useEffect } from 'react';

/** What a dialog shows gets the keyboard once it is there, so the arrow keys move it at once. Not when the person is somewhere else by then. */
export function useTakesFocus(ref: RefObject<HTMLElement | null>, ready = true) {
  useEffect(() => {
    const dialog = ready ? ref.current?.closest('[role="dialog"]') : undefined;
    if (dialog && document.activeElement === dialog) ref.current?.focus({ preventScroll: true });
  }, [ready]);
}
