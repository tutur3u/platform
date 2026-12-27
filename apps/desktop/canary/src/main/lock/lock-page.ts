import { fileURLToPath } from 'node:url';
import { WebContentsView } from 'electron';
import { appLocale } from '../language.ts';
import { languageOf } from '../strings.ts';
import { ownColour } from '../theme/theme.ts';
import { MARK } from '../this-mac/welcome.ts';
import { DRAG_EDGE } from '../window-top.ts';
import { lockText } from './text.ts';

/** What a lock page may ask for, and what it shows of the last try. */
export type Door = {
  ask(): void;
  /** A window came to the front. */
  seen(): void;
  readonly hasTouchId: boolean;
  readonly failed: boolean;
};

/** One page for each state. It has no script and names nothing of anybody. */
export function lockPageUrl(
  { hasTouchId, failed }: Pick<Door, 'hasTouchId' | 'failed'>,
  locale: string
): string {
  const t = lockText(locale);
  const under = failed
    ? `${t.failed}<br>${t.noPassword}`
    : hasTouchId
      ? t.orPassword
      : '';
  const html = `<!doctype html>
<html lang="${languageOf(locale)}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${t.title}</title>
<style>
:root { color-scheme: light dark; --page: #fffbfa; --ink: #26212b; --quiet: #6b6170; }
@media (prefers-color-scheme: dark) { :root { --page: #18151c; --ink: #f6eff4; --quiet: #b3a8b5; } }
* { box-sizing: border-box; }
${DRAG_EDGE}
body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; padding: 24px; background: var(--page); color: var(--ink); font: 500 15px/1.5 Nunito, system-ui; text-align: center; user-select: none; -webkit-user-select: none; cursor: default; }
.logo { width: 64px; height: 64px; }
h1 { margin: 24px 0; font-size: 24px; line-height: 1.3; font-weight: 700; }
button { all: unset; padding: 10px 22px; border-radius: 999px; background: var(--ink); color: var(--page); font-weight: 700; }
button:focus-visible { outline: none; background: color-mix(in srgb, var(--ink) 80%, var(--page)); }
@media (prefers-contrast: more), (forced-colors: active) { button:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; } }
p { min-height: 3em; max-width: 26em; margin: 16px 0 0; color: var(--quiet); }
</style>
<main>${MARK}<h1>${t.title}</h1><button type="button" autofocus>${hasTouchId ? t.touchId : t.password}</button><p role="status">${under}</p></main>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** The page over a locked window. It comes with the lock and goes with it. */
export class LockPage {
  readonly view: WebContentsView;
  readonly #door: Door;
  #url = '';

  constructor(door: Door) {
    this.#door = door;
    this.view = new WebContentsView({
      webPreferences: {
        // Not the session of any other page, and never written to disk.
        partition: 'app-lock',
        preload: fileURLToPath(
          new URL('../../preload/lock.cjs', import.meta.url)
        ),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        spellcheck: false,
        devTools: false,
      },
    });
    const { webContents: contents } = this.view;
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-frame-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
      answer(false)
    );
    contents.session.setPermissionCheckHandler(() => false);
    contents.ipc.on('lock:ask', ({ senderFrame }) => {
      if (senderFrame !== null && senderFrame === contents.mainFrame)
        door.ask();
    });
    // What it covers stays hidden meanwhile, whatever happens to this page.
    contents.on('render-process-gone', () => {
      if (!contents.isDestroyed()) this.#load();
    });
    this.update();
  }

  /** The last try, the colours or Touch ID may be different now. */
  update(): void {
    this.view.setBackgroundColor(ownColour());
    const url = lockPageUrl(this.#door, appLocale());
    if (url === this.#url) return;
    this.#url = url;
    this.#load();
  }

  focus(): void {
    const contents = this.view.webContents;
    if (contents && !contents.isDestroyed() && !contents.isFocused())
      contents.focus();
  }

  close(): void {
    const contents = this.view.webContents;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  #load(): void {
    void this.view.webContents.loadURL(this.#url).catch(() => {});
  }
}
