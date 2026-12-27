import { app, type Input, type WebContents } from 'electron';

/** ⌘K, or Ctrl+K where there is no such key, and nothing held with it. */
export const isSearchKey = (
  { type, key, meta, control, alt, shift }: Input,
  isMac = process.platform === 'darwin'
): boolean =>
  type === 'keyDown' &&
  key.toLowerCase() === 'k' &&
  (isMac ? meta && !control : control && !meta) &&
  !alt &&
  !shift;

/**
 * Hears the key on every page, before the page does. The menu alone would come
 * last, and a website that has its own use for the key would keep it.
 */
export function onSearchKey(host: {
  /** False: the key belongs to the page. */
  takes(): boolean;
  press(): void;
}): () => void {
  const onPage = (_event: unknown, page: WebContents) => {
    page.on('before-input-event', (event, input) => {
      if (!isSearchKey(input) || !host.takes()) return;
      // Neither the page nor the menu gets it, also while it is held down.
      event.preventDefault();
      if (!input.isAutoRepeat) host.press();
    });
  };
  app.on('web-contents-created', onPage);
  return () => void app.removeListener('web-contents-created', onPage);
}
