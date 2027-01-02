import { onBadge, pressBadge, updateBadge } from './updates/badge.ts';
import { fileURLToPath } from 'node:url';
import { type Rectangle, WebContentsView } from 'electron';
import type { Pins } from '../shared/apps/pins.ts';
import type { AppRows } from '../shared/apps/rows.ts';
import { initialsOf, unreadText } from '../shared/profile/words.ts';
import type { SidebarState } from '../shared/side/state.ts';
import {
  type BarItem,
  barPageUrl,
  isBarItem,
  isWebItem,
  type Saves,
  type WebItem,
} from './app-bar.ts';
import { giveFont } from './bar-font.ts';
import { appLocale, onLanguage } from './language.ts';
import { LOGO } from './libraries/icons.ts';
import { smallPicture } from './libraries/small-picture.ts';
import { isOn } from './offline/gate.ts';
import type { Strings } from './strings.ts';
import { sidebarLook } from './theme/theme.ts';
import { keepTopRoom } from './top-room.ts';

/** The buttons that open no app. */
const PRESSES = [
  'library',
  'fold',
  'search',
  'back',
  'auto',
  'offline',
] as const;
export type Press = (typeof PRESSES)[number];

/** What the sidebar shows as open. */
export type BarState = {
  active: string | null;
  signedIn: boolean;
  /** What is in front is of this Mac, and not of a library of the account. */
  here: boolean;
  /** The apps of this Mac or of the account. Without it, as `here` says. */
  pins?: 'out' | 'in';
  /** The name of the account's library, perhaps written by other people. */
  library: string;
  /** An address that holds its picture. Without one it has the logo. */
  picture?: string;
  /** The app in front saves on this Mac. Null: it does not, or none is there. */
  saves: Saves | null;
  /** The other library is on its way. */
  leaving: boolean;
};

/** Who is signed in. The name is empty until the app knows it. */
export type Member = {
  name: string;
  unread: number | null;
  /** An address that holds the picture itself. Empty without one. */
  picture: string;
  /** The app could not learn the name. This only stands in for it. */
  nameless?: true;
};

/** A place in the sidebar's own page. The page may send anything. */
function placeFrom(value: unknown): Rectangle | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, width, height } = value as Record<keyof Rectangle, unknown>;
  const isNumber = (one: unknown): one is number => Number.isFinite(one);
  return isNumber(x) && isNumber(y) && isNumber(width) && isNumber(height)
    ? { x, y, width, height }
    : null;
}

export type BarView = {
  view: WebContentsView;
  update(state: BarState): void;
  /** Null: nobody is signed in. */
  setProfile(member: Member | null): void;
  /** The marked app is still loading. */
  setWaiting(waiting: boolean): void;
  setFolded(
    folded: boolean,
    automatic?: boolean,
    width?: number,
    maxWidth?: number
  ): void;
  /** In full screen the buttons of the window are away. */
  setFull(full: boolean): void;
  /** Folded, the page beside it has the button that opens it. */
  setOutside(outside: boolean): void;
  /** Draws it again, with the apps that are in it now. */
  draw(): void;
  /** Draws a picture small, in its own page. */
  small(picture: string): Promise<string | null>;
  close(): void;
};

/** The sidebar. The app draws it, so no page load ever moves it. */
export function createBarView(options: {
  text: Strings;
  locale: string;
  hasLumen: boolean;
  /** The app's own pages are there, and so Settings. */
  hasPages: boolean;
  /** The apps that the person keeps in the bar. */
  pins(): Pins | undefined;
  /** How many rows of them the person wants to see. */
  rows(): AppRows;
  /** The search over all apps is there now. */
  hasSearch(): boolean;
  open(item: BarItem): void;
  /** `at`: the button, in the sidebar. `byKey`: no mouse pressed it. */
  press(button: Press, at: Rectangle | null, byKey: boolean): void;
  /** The name of a button that the sidebar can't show itself, or null. */
  hint?(text: unknown, at: Rectangle | null, byKey: boolean): void;
  /** The keyboard came to the button that stands on the page. */
  toOutside?(): void;
  /** The row of the person was pressed, which is here in the sidebar. */
  profile(at: Rectangle, byKey: boolean): void;
  /** Null when the pointer leaves. */
  hover(app: WebItem | null): void;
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
  contents.ipc.on(
    'bar:press',
    (_event, name: unknown, at: unknown, byKey: unknown) => {
      const place = name === 'update' ? placeFrom(at) : null;
      if (place) pressBadge(place);
      const button = PRESSES.find((other) => other === name);
      if (button) options.press(button, placeFrom(at), byKey === true);
    }
  );
  contents.ipc.on(
    'bar:hint',
    (_event, text: unknown, at: unknown, byKey: unknown) =>
      options.hint?.(text, placeFrom(at), byKey === true)
  );
  contents.ipc.on('bar:outside', () => options.toOutside?.());
  contents.ipc.on('bar:profile', (_event, value: unknown, byKey: unknown) => {
    const at = placeFrom(value);
    if (at) options.profile(at, byKey === true);
  });
  contents.ipc.on('bar:hover', (_event, app: unknown) =>
    options.hover(isWebItem(app) ? app : null)
  );

  let state: BarState | null = null;
  let member: Member | null = null;
  /** The picture that the page has. It may be large, so it goes only once. */
  let picture = '';
  const sendPicture = () => {
    picture = member?.picture ?? '';
    if (!contents.isDestroyed()) contents.send('bar:picture', picture);
  };
  let waiting = false;
  let automatic = false;
  let width = 256;
  let maxWidth = 420;
  let folded = false;
  let full = false;
  let outside = false;
  const send = () => {
    if (state && !contents.isDestroyed())
      contents.send('bar:state', {
        ...{ ...state, picture: state.picture || LOGO },
        offline: isOn(),
        ...{
          waiting,
          folded,
          outside,
          full,
          automatic,
          width,
          maxWidth,
          // The ring of the update button: how full, or turning without a share.
          look: {
            ...sidebarLook(),
            '--share': `${updateBadge()?.share ?? 25}`,
            '--turn': updateBadge()?.share === null ? 'running' : 'paused',
          },
        },
        update: updateBadge(),
        profile: member && {
          name: member.name,
          initials: member.nameless ? '' : initialsOf(member.name),
          badge: unreadText(member.unread),
        },
      } satisfies SidebarState);
  };
  keepTopRoom(contents);
  contents.on('dom-ready', () => {
    sendPicture();
    send();
    void giveFont(contents);
  });
  /** As many as the page has that is there now. */
  let rows: AppRows;
  let hasSearch: boolean;
  const draw = () => {
    const { text, hasLumen, hasPages, pins } = options;
    const locale = appLocale();
    rows = options.rows();
    hasSearch = options.hasSearch();
    const page = barPageUrl(
      ...([text, locale, hasLumen, hasPages, pins(), rows, hasSearch] as const)
    );
    if (!contents.isDestroyed()) void contents.loadURL(page).catch(() => {});
  };
  draw();
  contents.on('destroyed', onLanguage(draw));
  contents.on(
    'destroyed',
    onBadge(() => send())
  );

  return {
    view,
    update(next) {
      state = next;
      if (rows !== options.rows() || hasSearch !== options.hasSearch()) draw();
      view.setBackgroundColor(sidebarLook()['--sidebar-background'] ?? '');
      send();
    },
    setProfile(next) {
      member = next;
      if (picture !== (next?.picture ?? '')) sendPicture();
      send();
    },
    setWaiting(value) {
      waiting = value;
      send();
    },
    setFolded(value, auto = false, size = 256, limit = 420) {
      if (
        value === folded &&
        auto === automatic &&
        size === width &&
        limit === maxWidth
      )
        return;
      maxWidth = limit;
      automatic = auto;
      width = size;
      folded = value;
      send();
    },
    setFull(value) {
      if (value === full) return;
      full = value;
      send();
    },
    setOutside(value) {
      if (value === outside) return;
      outside = value;
      send();
    },
    draw,
    small: (whole) => smallPicture(contents, whole),
    close() {
      if (!contents.isDestroyed()) contents.close();
    },
  };
}
