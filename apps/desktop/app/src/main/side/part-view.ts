import { fileURLToPath } from 'node:url';
import { WebContentsView } from 'electron';
import { giveFont } from '../bar-font.ts';

/** The rules of each page here: no script, no address and no request. */
export const partPage = (style: string, body: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
<title></title>
<style>
:root { font-size: var(--text-size, 100%); background: transparent; }
* { box-sizing: border-box; }
body { margin: 0; overflow: hidden; font: 500 .75rem/1rem var(--font, system-ui), system-ui; user-select: none; cursor: default; }
${style}
</style>
${body}
</html>`)}`;

/**
 * A small part of the sidebar that lies over the page, in a view of its own, as
 * nothing in the sidebar's view can leave its edge. It never takes the keyboard
 * by itself, and shows nothing until it is placed.
 */
export function createPartView(options: {
  partition: string;
  preload: string;
  page: string;
  ready(): void;
}): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      // Never written to disk.
      partition: options.partition,
      preload: fileURLToPath(
        new URL(`../../preload/${options.preload}`, import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      focusOnNavigation: false,
    },
  });
  const { webContents: contents } = view;
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
    answer(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  view.setBackgroundColor('#00000000');
  view.setVisible(false);
  contents.on('dom-ready', () => {
    void giveFont(contents);
    options.ready();
  });
  void contents.loadURL(options.page).catch(() => {});
  return view;
}
