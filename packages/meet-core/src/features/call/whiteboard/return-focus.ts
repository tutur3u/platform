'use client';

import { useRef } from 'react';

/**
 * Dialog focus handlers that hand focus back to whatever opened the dialog.
 * The board dialogs open from plain buttons, not a `DialogTrigger`, so the
 * dialog has no trigger of its own to return focus to. When the opener is
 * gone (the dialog's action left the list), focus falls back as usual.
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    // Runs before the dialog moves focus, so the opener still holds it.
    onOpenAutoFocus: () => {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement ? active : null;
    },
    onCloseAutoFocus: (event: Event) => {
      const target = opener.current;
      opener.current = null;
      if (!target?.isConnected) return;
      event.preventDefault();
      target.focus();
    },
  };
}
