import type { App } from 'electron';

/** Count input across every view, without retaining a key or mouse position. */
export function updateActivity(now = () => performance.now()) {
  let last = now();
  let generation = 0;
  let typed = 0;
  const used = () => {
    last = now();
    generation++;
  };
  return {
    used,
    quietFor: (seconds: number) => now() - last >= seconds * 1000,
    /**
     * A slow save must not hide an intervening input, even in the same
     * millisecond. Only a key can add text: whoever pressed Restart may go on
     * moving the mouse, or press once more.
     */
    checkpoint(isAsked = false) {
      const count = () => (isAsked ? typed : generation);
      const start = count();
      return () => count() === start;
    },
    watch(app: App) {
      used();
      app.on('did-become-active', used);
      app.on('browser-window-focus', used);
      app.on('web-contents-created', (_, page) => {
        page.on('before-input-event', (_event, input) => {
          used();
          if (input?.type === 'keyDown') typed++;
        });
        page.on('before-mouse-event', used);
        page.on('focus', used);
      });
    },
  };
}

export const activity = updateActivity();
