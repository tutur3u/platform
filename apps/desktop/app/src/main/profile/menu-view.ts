import { fileURLToPath } from 'node:url';
import { type View, WebContentsView } from 'electron';
import type { AppLanguage } from '../../shared/apps/words.ts';
import {
  initialsOf,
  profileWords,
  unreadText,
} from '../../shared/profile/words.ts';
import { giveFont } from '../bar-font.ts';
import { isLocked } from '../lock/state.ts';
import { keepColours } from '../theme/live-style.ts';
import { plannerColours } from '../theme/theme.ts';
import type { Profile } from './account.ts';
import {
  CARD_EDGE,
  CARD_WIDTH,
  type Choice,
  isChoice,
  type MenuParts,
  menuPageUrl,
} from './menu-page.ts';

/** Where the row lies in the window. */
export type Row = { x: number; y: number; width: number; height: number };
const GAP = 8;

/**
 * Beside the sidebar, with its foot at the foot of the row. Where the window is
 * too narrow for that, it moves over the sidebar and stays whole.
 */
export function cardPlace(
  size: { width: number; height: number },
  row: Row,
  beside: number
): { left: number; bottom: number } {
  const most = size.width - CARD_WIDTH - CARD_EDGE;
  return {
    left: Math.max(CARD_EDGE, Math.min(beside + GAP, most)),
    bottom: Math.max(CARD_EDGE, size.height - row.y - row.height),
  };
}

export type MenuNow = {
  /** "What's new" has something that nobody has seen here. */
  hasNews: boolean;
  /** Offline mode is on. */
  isOffline: boolean;
};

/** The open menu. It is made with the click and is gone when it closes. */
export type ProfileMenu = {
  readonly view: View;
  update(profile: Profile): void;
  close(): void;
};

export function openProfileMenu(host: {
  stage: View;
  size: { width: number; height: number };
  row: Row;
  /** Where the sidebar ends, and the menu begins. */
  beside: number;
  language: AppLanguage;
  /** What else the app has to open. */
  has: MenuParts;
  profile: Profile;
  now(): MenuNow;
  /** Right after it has closed. */
  choose(choice: Choice): void;
  /** `byHand`: nothing else has taken the keyboard. `byKey`: a key closed it. */
  closed(byHand: boolean, byKey: boolean): void;
}): ProfileMenu {
  const { stage, size, row, language } = host;
  const view = new WebContentsView({
    webPreferences: {
      // Not the web apps' partition, and never written to disk.
      partition: 'app-profile',
      preload: fileURLToPath(
        new URL('../../preload/profile.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  view.setBackgroundColor('#00000000');
  // The size may come with a place on the screen, which is none in the window.
  const { width, height } = size;
  view.setBounds({ x: 0, y: 0, width, height });
  const contents = view.webContents;
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
    answer(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  keepColours(contents, plannerColours);

  let { profile } = host;
  let state: 'open' | 'closing' | 'closed' = 'open';
  const close = (byHand = false, byKey = false) => {
    if (state === 'closed') return;
    state = 'closed';
    stage.removeChildView(view);
    if (!contents.isDestroyed()) contents.close();
    host.closed(byHand, byKey);
  };
  const send = () => {
    if (state !== 'open' || contents.isDestroyed()) return;
    const t = profileWords(language);
    const unread = unreadText(profile.unread);
    contents.send('profile:state', {
      ...cardPlace(size, row, host.beside),
      name: profile.name || t.account,
      email: profile.email,
      ...{ initials: initialsOf(profile.name), picture: profile.picture },
      ...host.now(),
      unread,
      unreadLabel: unread && t.unread.replace('{n}', unread),
    });
  };
  contents.on('dom-ready', () => {
    if (state !== 'open') return;
    send();
    void giveFont(contents);
    stage.addChildView(view);
    contents.focus();
    contents.once('blur', () => {
      if (state !== 'open') return;
      // Hiding the stage can fire blur inside Electron's child traversal.
      // Reject input immediately and detach after that traversal returns.
      state = 'closing';
      setImmediate(close);
    });
  });
  contents.on('render-process-gone', () => close());
  const isMine = ({ senderFrame }: Electron.IpcMainEvent) =>
    state === 'open' &&
    !isLocked() &&
    senderFrame !== null &&
    senderFrame === contents.mainFrame;
  contents.ipc.on('profile:close', (event, byKey: unknown) => {
    if (isMine(event)) close(true, byKey === true);
  });
  contents.ipc.on('profile:choose', (event, choice: unknown) => {
    if (!isMine(event) || !isChoice(choice)) return;
    close(true);
    host.choose(choice);
  });
  contents.loadURL(menuPageUrl(language, host.has)).catch(() => close());

  return {
    view,
    update(next) {
      profile = next;
      send();
    },
    close: () => close(),
  };
}
