import { fileURLToPath } from 'node:url';
import { WebContentsView } from 'electron';
import {
  type BarApp,
  type BarItem,
  barPageUrl,
  inkOn,
  isBarApp,
  isBarItem,
} from './app-bar.ts';
import type { Strings } from './strings.ts';

export type BarView = {
  view: WebContentsView;
  update(active: string | null, colour: string, signedIn: boolean): void;
  /** The marked app is still loading. */
  setWaiting(waiting: boolean): void;
  close(): void;
};

/** The column of apps. The app draws it, so no page load ever moves it. */
export function createBarView(options: {
  text: Strings;
  locale: string;
  hasLumen: boolean;
  open(item: BarItem): void;
  /** Null when the pointer leaves. */
  hover(app: BarApp | null): void;
}): BarView {
  const view = new WebContentsView({
    webPreferences: {
      // Not the web apps' partition, and never written to disk.
      partition: 'app-bar',
      preload: fileURLToPath(new URL('../preload/bar.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      focusOnNavigation: false,
    },
  });
  const contents = view.webContents;
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
    answer(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  contents.ipc.on('bar:open', (_event, app: unknown) => {
    if (isBarItem(app)) options.open(app);
  });
  contents.ipc.on('bar:hover', (_event, app: unknown) =>
    options.hover(isBarApp(app) ? app : null)
  );

  let state: {
    active: string | null;
    page: string;
    ink: string;
    signedIn: boolean;
  } | null = null;
  let waiting = false;
  const send = () => {
    if (state && !contents.isDestroyed())
      contents.send('bar:state', { ...state, waiting });
  };
  contents.on('dom-ready', send);
  void contents
    .loadURL(barPageUrl(options.text, options.locale, options.hasLumen))
    .catch(() => {});

  return {
    view,
    update(active, colour, signedIn) {
      state = { active, page: colour, ink: inkOn(colour), signedIn };
      view.setBackgroundColor(colour);
      send();
    },
    setWaiting(value) {
      waiting = value;
      send();
    },
    close() {
      if (!contents.isDestroyed()) contents.close();
    },
  };
}
