import type { WebContents } from 'electron';
import { onColours } from './theme.ts';

/**
 * Keeps the colours of a page right, also while it is open. It only ever adds
 * a style made here, so it needs no script in the page.
 */
export function keepColours(
  contents: WebContents,
  /** Null while the page is none of ours. */
  style: () => string | null,
  /** Says when the style may be another one. */
  onChange: (run: () => void) => () => void = onColours
): void {
  let key: Promise<string> | null = null;
  let last = '';
  const put = (isNew: boolean) => {
    if (contents.isDestroyed()) return;
    const css = style();
    if (isNew) {
      // The old style went with the old document.
      key = null;
      last = '';
    }
    if (css === null || css === last) return;
    const old = key;
    last = css;
    key = css ? contents.insertCSS(css) : null;
    key?.catch(() => {});
    // The new one is there first, so the old look never shows in between.
    void Promise.resolve(key)
      .then(() => old)
      .then((name) => {
        if (name && !contents.isDestroyed())
          return contents.removeInsertedCSS(name);
      })
      .catch(() => {});
  };
  contents.on('dom-ready', () => put(true));
  const stop = onChange(() => put(false));
  contents.once('destroyed', stop);
}
