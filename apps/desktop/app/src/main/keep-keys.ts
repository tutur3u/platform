import { app, type WebContents } from 'electron';

/**
 * While something covers the window, no key reaches a page behind it: neither a
 * website nor Lumen nor the planner. A page that takes the keyboard by itself
 * loses it again. The result ends it.
 */
export function keepKeys(cover: {
  isThere(): boolean;
  isMine(page: WebContents): boolean;
  focus(): void;
}): () => void {
  const isBehind = (page: WebContents) =>
    cover.isThere() && !cover.isMine(page);
  const onPage = (_event: unknown, page: WebContents) => {
    page.on('focus', () => {
      // The change has to end before the keyboard can go back.
      if (isBehind(page))
        setImmediate(() => {
          if (cover.isThere()) cover.focus();
        });
    });
    page.on('before-input-event', (event) => {
      if (isBehind(page)) event.preventDefault();
    });
  };
  app.on('web-contents-created', onPage);
  return () => void app.removeListener('web-contents-created', onPage);
}
