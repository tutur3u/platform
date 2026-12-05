import { useEffect, useRef } from 'react';
import { type ReviewShortcut, reviewShortcutFor } from './shortcuts';

/**
 * Listens for Review shortcuts on the window while `enabled`. Key presses in
 * fields, editable regions, dialogs and menus never reach `onShortcut`.
 */
export function useReviewShortcuts(
  enabled: boolean,
  onShortcut: (shortcut: ReviewShortcut) => void
) {
  const handler = useRef(onShortcut);
  handler.current = onShortcut;

  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent) => {
      const shortcut = reviewShortcutFor(event);
      if (!shortcut) return;
      event.preventDefault();
      handler.current(shortcut);
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [enabled]);
}
