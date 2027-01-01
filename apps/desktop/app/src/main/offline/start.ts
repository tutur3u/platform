import { join } from 'node:path';
import { app, dialog, type MenuItemConstructorOptions } from 'electron';
import { isAppId } from '../../shared/apps/list.ts';
import { appName } from '../../shared/apps/words.ts';
import { pagesRenewed } from '../account-renewal.ts';
import { account } from '../active-account.ts';
import { isBarItem } from '../app-bar.ts';
import type { AppWindow } from '../app-window.ts';
import { isDownloading, stopDownloads } from '../downloads.ts';
import { appLanguage } from '../language.ts';
import { hasQuestion, isLocked, whenOpen, whileOpen } from '../lock/state.ts';
import type { LumenService } from '../lumen/service.ts';
import { stringsFor } from '../strings.ts';
import { isOn } from './gate.ts';
import { OfflineMode } from './mode.ts';
import { isUnderWay, isWaiting, onceEnded } from './under-way.ts';
import { offlineWords } from './words.ts';

/** What the window and the menus may do with Offline mode. */
export type OfflinePart = {
  /**
   * While it is on: this needs a connection. The person may go online, and the
   * app that was meant opens then. Otherwise it does nothing.
   */
  ask(app?: string): void;
  /** Runs it now, or asks. */
  needs(run: () => void): void;
  toggle(): void;
  /** The same for whoever says which. Nothing happens if it is so already. */
  turn(on: boolean): void;
  /** Its entry in the menu of the app, before those that are there already. */
  items(
    isChoosing: boolean,
    others?: MenuItemConstructorOptions[]
  ): MenuItemConstructorOptions[];
};

/** After such a wait nobody expects the mode to come on by itself. */
const LONG_MS = 10_000;

/** Before the app is ready: the mode of the last time holds at once. */
export function startOffline(
  now: () => {
    appWindow: AppWindow | null;
    lumen: LumenService | null | undefined;
    notices: { changed(): void };
    showMenu(): void;
    tellPages(): void;
  }
): OfflinePart {
  const box = (
    options: { message: string; detail: string; buttons: string[] },
    then: (button: number) => void = () => {}
  ) =>
    whileOpen(async (signal) => {
      const window = now().appWindow?.window;
      if (!window) return 0;
      const all = { ...options, defaultId: 0, cancelId: 0, signal };
      return (await dialog.showMessageBox(window, all)).response;
    }, 0).then(then, () => {});
  const tell = (message: string, detail: string) =>
    box({ message, detail, buttons: [offlineWords(appLanguage()).ok] });
  const busy = () => {
    const { busyTitle, busyBody } = offlineWords(appLanguage());
    void tell(busyTitle, busyBody);
    return false;
  };
  const unsaved = () => {
    const { busyTitle, homeBody } = offlineWords(appLanguage());
    void tell(busyTitle, homeBody);
    return false;
  };
  /** True if the person chooses the second button. */
  const agrees = async (message: string, detail: string, go: string) => {
    let isAgreed = false;
    const buttons = [offlineWords(appLanguage()).stayOnline, go];
    await box({ message, detail, buttons }, (button) => {
      isAgreed = button === 1;
    });
    return isAgreed;
  };
  /** Whoever is in their account sees other entries now than a moment ago. */
  const tellHere = () => {
    const t = offlineWords(appLanguage());
    const { mac } = stringsFor(appLanguage());
    return tell(
      t.hereTitle,
      t.hereBody.replace('{mac}', () => mac)
    );
  };
  const mode = new OfflineMode(join(app.getPath('userData'), 'offline.json'), {
    async leave() {
      const { appWindow, lumen } = now();
      if (hasQuestion()) return busy();
      // Lumen may still be writing, and the person waits for it.
      if ((await lumen?.mayClose()) === false) return false;
      const t = offlineWords(appLanguage());
      const { downloadTitle, downloadBody, goOffline } = t;
      // It belongs to no page, so it would go on without one.
      if (
        isDownloading() &&
        !(await agrees(downloadTitle, downloadBody, goOffline))
      )
        return false;
      await pagesRenewed(account.store());
      const isGone = (await appWindow?.goesOffline?.()) ?? true;
      if (isGone === 'busy') return busy();
      if (isGone === 'unsaved') return unsaved();
      if (!isGone) return false;
      stopDownloads();
      // From here on none starts: see `mayStart` in lumen-start.ts.
      await lumen?.close();
      return true;
    },
    mayEnd: async () => (await now().appWindow?.mayComeOnline?.()) ?? true,
    busy,
    changed() {
      const { notices, showMenu, tellPages } = now();
      showMenu();
      notices.changed();
      tellPages();
    },
    notSaved() {
      const t = offlineWords(appLanguage());
      void tell(t.notSavedTitle, t.notSavedBody);
    },
  });
  const choose = (on: boolean, then?: string) => {
    if (isLocked()) return;
    if (isWaiting()) {
      onceEnded(null);
      return now().showMenu();
    }
    if (on && isUnderWay()) return wait();
    const item = then === 'online' || isBarItem(then) ? then : undefined;
    mode
      .choose(on)
      .then(async (isDone) => {
        if (isDone) await now().appWindow?.offlineTurned?.(item, tellHere);
      })
      .catch(() => console.warn('[offline] The mode could not be changed'));
  };
  /** An update is looked for or downloaded. The mode comes when that has ended. */
  const wait = () => {
    const t = offlineWords(appLanguage());
    const since = Date.now();
    const ended = new Promise<void>((resolve) => onceEnded(resolve));
    now().showMenu();
    // The pages may ask something then, so this box has to be gone.
    const closed = tell(t.waitTitle, t.waitBody);
    void Promise.all([ended, closed])
      .then(whenOpen)
      .then(
        () =>
          Date.now() - since < LONG_MS ||
          agrees(t.nowTitle, t.nowBody, t.goOffline)
      )
      .then((isWanted) => isWanted && choose(true));
  };
  const ask = (then?: string) => {
    if (!isOn()) return;
    const language = appLanguage();
    const t = offlineWords(language);
    const message = isAppId(then)
      ? t.app.replace('{app}', () => appName(then, language))
      : t.title;
    const buttons = [t.stay, t.goOnline];
    const detail = then === 'lumen' ? t.lumenBody : t.body;
    void box({ message, detail, buttons }, (button) => {
      if (button === 1) choose(false, then);
    });
  };
  return {
    ask,
    needs: (run) => (isOn() ? ask() : run()),
    toggle: () => choose(!isOn()),
    turn: (on) => {
      if (on !== isOn()) choose(on);
    },
    items: (isChoosing, others = []) => [
      {
        label: offlineWords(appLanguage())[isWaiting() ? 'waiting' : 'mode'],
        type: 'checkbox',
        checked: isOn(),
        enabled: !isChoosing,
        click: () => choose(!isOn()),
      },
      ...others,
    ],
  };
}
