import { useEffect, useRef } from 'react';

/**
 * Returns focus after a control disables or removes itself. Call the returned
 * function when the viewer activates the control. Once `stateKey` has changed
 * and `ready` is true, `target` receives focus, but only if focus fell back to
 * the page or stayed on a disabled control.
 */
export function useRestoreFocus(
  stateKey: string,
  ready: boolean,
  target: () => HTMLElement | null
) {
  const armed = useRef<{ from: string; moved: boolean } | null>(null);
  useEffect(() => {
    const pending = armed.current;
    if (!pending) return;
    if (stateKey !== pending.from) pending.moved = true;
    if (!pending.moved || !ready) return;
    armed.current = null;
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      active.matches('button:disabled, input:disabled, textarea:disabled')
    ) {
      target()?.focus();
    }
  });
  return () => {
    armed.current = { from: stateKey, moved: false };
  };
}
