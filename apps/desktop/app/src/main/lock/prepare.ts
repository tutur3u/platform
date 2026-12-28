import {
  app,
  BaseWindow,
  dialog,
  type MenuItemConstructorOptions,
  powerMonitor,
  systemPreferences,
  webContents,
} from 'electron';
import { isMeetPage } from '../permissions.ts';
import { ownColour } from '../theme/theme.ts';
import { AppLock, type Outcome } from './app-lock.ts';
import { Curtain, setDoor } from './curtain.ts';
import { type LockActions, lockedMenu, lockItems } from './lock-menu.ts';
import { readLockSettings, writeLockSettings } from './settings.ts';
import { isLocked, onHeldUp, onLockNews, whileOpen } from './state.ts';
import type { LockSetting } from './table.ts';
import { lockText } from './text.ts';

const LOOK_MS = 10_000;

/** What the lock needs of the rest of the app. */
export type LockHost = {
  /** Where the setting is kept. */
  file: string;
  /** Somebody has used the app before, and this is not a test. */
  mayOffer: boolean;
  about(): string;
  /** The window of the app, or null while there is none. */
  window(): BaseWindow | null;
  /** Shows the window of the app, or the bare one of the lock. */
  show(url?: string): void;
  /** The menu is another one now. */
  changed(): void;
  /** Something else was chosen for the lock, in the menu or in a page. */
  chosen(): void;
};

export type PreparedLock = {
  /** Remembers a link for later. False: the app is open, go on. */
  holds(url?: string): boolean;
  /** For a locked app without a window. No other page exists behind it. */
  showBare(): void;
  /** What the menu of the app says about the lock. */
  items(): MenuItemConstructorOptions[];
  /** All of the menu now, or null while the app is open. */
  lockedMenu(): MenuItemConstructorOptions[] | null;
  /** For the page of the settings. It has no way to open the app. */
  setting: LockSetting;
};

/** The lock of the app on this Mac. Null where there is none yet. */
export function prepareLock(host: LockHost): PreparedLock | null {
  if (process.platform !== 'darwin') return null;
  const t = lockText();
  /** The newest link that came while the app was locked. */
  let held: string | undefined;
  let bare: BaseWindow | null = null;

  const lock = new AppLock(readLockSettings(host.file), {
    async prove(what, after) {
      // Resolves after Touch ID or the password, and rejects otherwise.
      await systemPreferences.promptTouchID(
        // Without words Electron refuses, so nothing is proven then.
        what === 'later' ? (t.later[after] ?? '') : t.reasons[what]
      );
      return true;
    },
    now: () => performance.now(),
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    isInCall: () =>
      webContents
        .getAllWebContents()
        .some((page) => isMeetPage(page.getURL()) && page.isCurrentlyAudible()),
    isInFront: () => BaseWindow.getFocusedWindow() !== null,
    isActive: () => app.isActive(),
    save: (settings) => writeLockSettings(host.file, settings),
  });
  setDoor({
    ask: () => void lock.unlock(),
    seen: () => lock.seen(),
    get hasTouchId() {
      return systemPreferences.canPromptTouchID();
    },
    get failed() {
      return lock.failed;
    },
  });

  const tell = (message: string, detail: string) =>
    whileOpen(async (signal) => {
      const window = host.window();
      if (window)
        await dialog.showMessageBox(window, { message, detail, signal });
    }, undefined);
  const report = async (change: Promise<Outcome>) => {
    const outcome = await change;
    // The menu has already marked what was clicked.
    host.changed();
    if (outcome === 'done') host.chosen();
    if (outcome === 'not-proven') await tell(t.notProven, t.notProvenText);
    if (outcome === 'not-saved') await tell(t.notSaved, t.notSavedText);
  };
  /** Says first what the lock is, and what it is not. */
  const turnOn = async (no: string) => {
    const window = host.window();
    const yes = await whileOpen(async (signal) => {
      if (!window) return false;
      const { response } = await dialog.showMessageBox(window, {
        message: t.offer,
        detail: t.offerText,
        // Return answers nothing here: Electron takes it from the first button
        // and gives Escape to that one. A lock never comes from a stray key.
        buttons: [no, t.yes],
        defaultId: 0,
        cancelId: 0,
        signal,
      });
      return response === 1;
    }, false);
    if (yes) await report(lock.change({ on: true }));
    else host.changed();
  };
  const actions: LockActions = {
    get settings() {
      return lock.settings;
    },
    lockNow: () => lock.lock('asked'),
    unlock() {
      host.show();
      void lock.unlock();
    },
    turn(on) {
      if (on) host.show();
      return on ? turnOn(t.cancel) : report(lock.change({ on }));
    },
    after: (after) => report(lock.change({ after })),
  };

  const closeTools = () => {
    for (const page of webContents.getAllWebContents())
      if (page.isDevToolsOpened()) page.closeDevTools();
  };
  app.on('web-contents-created', (_event, page) => {
    page.on('devtools-opened', () => {
      if (isLocked()) page.closeDevTools();
    });
  });
  onLockNews(() => {
    host.changed();
    if (isLocked()) return closeTools();
    const url = held;
    const before = bare;
    held = undefined;
    if (before || url) host.show(url);
    before?.destroy();
  });

  app.on('did-resign-active', () => lock.left());
  app.on('did-become-active', () => lock.came());
  const asleep = () => lock.lock('asleep');
  // These three come before anybody else can sit down here.
  powerMonitor.on('suspend', asleep);
  powerMonitor.on('lock-screen', asleep);
  powerMonitor.on('user-did-resign-active', asleep);
  // The window may have been in front all along.
  powerMonitor.on('unlock-screen', () => lock.seen());
  onHeldUp((ms) => lock.held(ms));
  setInterval(() => {
    lock.look();
    if (host.mayOffer && host.window() && lock.mayOffer()) void turnOn(t.no);
  }, LOOK_MS);

  return {
    holds(url) {
      if (isLocked()) held = url ?? held;
      return isLocked();
    },
    showBare() {
      if (!bare) {
        bare = new Curtain(ownColour()).window;
        bare.on('closed', () => {
          bare = null;
        });
      }
      if (bare.isMinimized()) bare.restore();
      bare.show();
    },
    items: () => lockItems(t, actions),
    lockedMenu: () =>
      isLocked() ? lockedMenu(t, host.about(), actions) : null,
    setting: {
      get settings() {
        return lock.settings;
      },
      get hasTouchId() {
        return systemPreferences.canPromptTouchID();
      },
      lockNow: actions.lockNow,
      turn: actions.turn,
      after: actions.after,
    },
  };
}
