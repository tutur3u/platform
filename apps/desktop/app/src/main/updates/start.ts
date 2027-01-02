import { activity } from '../update-activity.ts';
import { join } from 'node:path';
import {
  app,
  autoUpdater,
  BaseWindow,
  type MenuItemConstructorOptions,
  net,
  webContents,
} from 'electron';
import { CHANNEL } from '../../shared/news/entries.ts';
import type {
  Channel,
  UpdateDriver,
  UpdateSettings,
} from '../../shared/updates.ts';
import type { AppWindow } from '../app-window.ts';
import { UPDATE_FEED_URL, UPDATE_INTERVAL_MS } from '../config.ts';
import { appLanguage, onLanguage, appText as text } from '../language.ts';
import { hasQuestion, isLocked } from '../lock/state.ts';
import { NEWS_PLACE } from '../news/news-once.ts';
import type { privateUpdates } from '../no-private-update.ts';
import { microphone } from '../dictation/microphone.ts';
import { isDownloading } from '../downloads.ts';
import type { Session } from '../engine/contract.ts';
import { isAsked } from '../pages/own-calls.ts';
import { createDownloadOffer } from '../offer-download.ts';
import { isMeetPage } from '../permissions.ts';
import type { UpdateBlock } from '../private-update/enrollment.ts';
import { onColours } from '../theme/theme.ts';
import { unmarkUpdate } from '../unpacked-update.ts';
import { createUpdateNotice, readFeed } from '../update-notice.ts';
import { createUpdater } from '../updater.ts';
import { onPressBadge, tellBadge } from './badge.ts';
import { mayCloseFor } from './blocks.ts';
import { createChannelDriver } from './channels.ts';
import { ChoiceFile } from './choice-file.ts';
import { createUpdateControl, type UpdateControl } from './control.ts';
import { hasEngineWork, whyEngineStays } from './engine-work.ts';
import { LaterFile } from './later-file.ts';
import { createLeave } from './leave.ts';
import { updateItems } from './menu.ts';
import { MissedFile } from './missed-file.ts';
import { createNotice, type UpdateNotice } from './notice.ts';
import { badgeOf } from './notice-state.ts';
import { createNoticeView } from './notice-view.ts';
import { hearOpened, sayOpened } from './opened.ts';
import { offerPlace } from './place.ts';
import { createPublicUpdates } from './public.ts';
import { stays } from './stays.ts';

const SETTLE_MS = 30_000;
/** Nobody has used this app for this many seconds. */
const IDLE_SECONDS = 60;

type Host = {
  privateUpdates: typeof privateUpdates;
  isPlain: boolean;
  window(): AppWindow | null;
  blocked(): false | UpdateBlock;
  /** Null while no engine runs. */
  engine(): Session | null;
  refused(): Promise<string | null>;
  /** The menu and the pages show it again. */
  changed(): void;
  /** Opens Settings at this place. */
  openSettings(place: string): void;
};

/** What Settings shows until the app has started. */
export const NO_UPDATES: UpdateSettings = {
  update: null,
  channels: {
    current: CHANNEL,
    choices: ['stable', 'nightly'],
    ready: [],
    canOpen: false,
    opening: null,
  },
};

export type Updates = Pick<UpdateNotice, 'tellUpdated' | 'toldUpdated'> & {
  /** No updater may still bring the last build back. */
  isKept(): boolean;
  control: UpdateControl;
  items(): MenuItemConstructorOptions[];
  /** There is another window. */
  windowChanged(): void;
};

/** Connects the one store with the updater that this build has. */
export function startUpdates(host: Host): Updates {
  const control = createUpdateControl({
    channel: CHANNEL,
    changed() {
      host.changed();
      notice.draw();
      badge();
    },
    moved() {
      notice.moved();
      badge();
    },
  });
  const badge = () => {
    const { update, canAccept = false } = control.read();
    tellBadge(badgeOf(update, appLanguage() === 'vi', canAccept));
  };
  const notice = createNotice({
    control,
    later: new LaterFile(join(app.getPath('userData'), 'update-later.json')),
    isVi: () => appLanguage() === 'vi',
    window: host.window,
    openNews: () => host.openSettings(NEWS_PLACE),
    openSettings: () => host.openSettings('/settings/updates'),
    view: createNoticeView,
  });
  onPressBadge((at) => notice.show(at));
  stays.keep(join(app.getPath('userData'), 'update-stays.log'));
  onLanguage(notice.draw);
  onLanguage(badge);
  onColours(notice.draw);
  /** The menu of a private updater that is not connected to the store. */
  let ownItems: () => MenuItemConstructorOptions[] = () => [];
  let isKept = () => true;
  const privateHost = {
    keptWhen(is: () => boolean) {
      isKept = is;
    },
    menu(items: () => MenuItemConstructorOptions[]) {
      ownItems = items;
      host.changed();
    },
    current: host.window,
    blocked: host.blocked,
    refused: host.refused,
    attach: (driver: UpdateDriver) => control.attach(driver),
  };
  host.privateUpdates(host.isPlain, privateHost);
  const channels = createChannelDriver({}, leaveFor(host));
  const notify = control.channels(channels);
  const refresh = () => void channels.refresh().then(notify);
  refresh();
  setInterval(refresh, UPDATE_INTERVAL_MS);
  startPublic(host, control);
  sayOpened(() => {
    const window = host.window()?.window;
    return !!window && !window.isDestroyed() && window.isVisible();
  });
  void offerPlace(() => host.window()?.window).catch(() =>
    console.warn('[place] Nobody could be asked')
  );
  return {
    control,
    items() {
      const { update } = control.read();
      return update
        ? updateItems(control, update, appLanguage() === 'vi', {
            // The answer of a check shows there.
            openSettings: () => host.openSettings('/settings/updates'),
            showNotice: notice.hasNews ? notice.show : null,
          })
        : ownItems();
    },
    windowChanged: notice.draw,
    isKept: () => isKept(),
    tellUpdated: notice.tellUpdated,
    toldUpdated: notice.toldUpdated,
  };
}

/** No page is in a call or plays a sound. */
const isSilent = () =>
  webContents
    .getAllWebContents()
    .every(
      (page) =>
        !page.isDestroyed() &&
        !isMeetPage(page.getURL()) &&
        !page.isCurrentlyAudible()
    );

/** Quits this app after the person has gone on to another one of ours. */
export const leaveFor = (host: Pick<Host, 'window' | 'blocked' | 'engine'>) =>
  createLeave({
    hear: hearOpened,
    checkpoint: () => activity.checkpoint(),
    async isFree() {
      const isQuiet = () =>
        !host.blocked() &&
        !isLocked() &&
        !hasQuestion() &&
        !isAsked() &&
        !BaseWindow.getFocusedWindow() &&
        !isDownloading() &&
        !microphone.isWanted() &&
        isSilent();
      if (!isQuiet()) return false;
      const engine = host.engine();
      if (engine && (await hasEngineWork(engine))) return false;
      return (await host.window()?.isDone?.()) !== false && isQuiet();
    },
    quit() {
      const window = host.window();
      if (window) return window.closeForUpdate?.(() => app.quit()) ?? false;
      app.quit();
      return true;
    },
  });

/**
 * Only Stable and Nightly ask the public feed. Any other build, such as a
 * packaged Dev, neither reads it nor loads the updater of macOS.
 */
export function startPublic(
  host: Pick<Host, 'window' | 'blocked' | 'engine'>,
  control: Pick<UpdateControl, 'attach'>,
  channel: Channel = CHANNEL,
  feedUrl = UPDATE_FEED_URL
): void {
  if (channel !== 'stable' && channel !== 'nightly') return;
  let feed = '';
  const offer = createDownloadOffer(text);
  const missed = new MissedFile(
    join(app.getPath('userData'), 'update-missed.json'),
    app.getVersion()
  );
  const notice = createUpdateNotice({
    version: app.getVersion(),
    load: async () => feed,
    tell: () => offer.show(host.window()?.window),
    withdraw: () => void offer.close(),
    isMissed: () => missed.ready(),
  });
  let heard = () => {};
  const updater = createUpdater({
    feedUrl,
    isPackaged: app.isPackaged,
    platform: process.platform,
    loadBackend: () => autoUpdater,
    unpacked: () => unmarkUpdate(app.getPath('home')),
    failed: (isFinal) => notice.failed(isFinal),
    changed: () => heard(),
  });
  const load = () => readFeed(net, feedUrl);
  const looks = (found: string) => {
    feed = found;
    void notice.check();
  };
  // macOS updates nothing here, so the person hears of a new version.
  if (updater.status === 'unavailable') {
    const look = () => void load().then(looks, () => looks(''));
    look();
    setInterval(look, UPDATE_INTERVAL_MS);
  }
  if (updater.status !== 'enabled') return;

  const install = () => void updater.install();
  const isIdle = () => {
    const window = host.window();
    return (
      window?.canQuitForUpdate?.() === true &&
      !host.blocked() &&
      !isLocked() &&
      !hasQuestion() &&
      activity.quietFor(IDLE_SECONDS) &&
      BaseWindow.getAllWindows().every((one) => one === window.window) &&
      isSilent()
    );
  };
  /** The person asked for it, so the window may ask about unsaved text. */
  const installAsked = async () => {
    // It offers what this button does, so it must not hold the button back.
    await offer.close();
    const isHeld = () => {
      if (isLocked() || hasQuestion()) return !stays.because('question');
      const block = host.blocked();
      // Without a window, nobody can be asked about unsent text.
      const mayGo = host.window() ? mayCloseFor(block) : !block;
      return !mayGo && !stays.blocked(block);
    };
    if (isHeld()) return false;
    const engine = host.window() ? null : host.engine();
    if (engine) {
      const why = await whyEngineStays(engine);
      if (why) return stays.because(why);
      // Something may have begun while the engine was asked.
      if (isHeld()) return false;
      const current = host.window() ? null : host.engine();
      if (current && current !== engine) return stays.because('starting');
    }
    const window = host.window();
    if (window) return window.closeForUpdate?.(install) ?? false;
    return updater.install();
  };
  const updates = createPublicUpdates({
    updater,
    version: app.getVersion(),
    file: new ChoiceFile(join(app.getPath('userData'), 'updates.json')),
    load,
    looks,
    isOnline: () => net.isOnline(),
    isIdle,
    async restart() {
      stays.begin('idle');
      let isGoing = false;
      const arm = () => (isGoing = isIdle());
      await host.window()?.quitForUpdate?.(arm, install);
      stays.end(isGoing);
      changed();
    },
    async installNow() {
      stays.begin('press');
      const isGoing = await installAsked();
      stays.end(isGoing);
      return isGoing;
    },
    changed: () => changed(),
  });
  const changed = control.attach(updates.driver);
  heard = () => {
    const is = updater.now?.is;
    if (is === 'ready') notice.ready();
    else if (is === 'none') notice.worked();
    updates.heard();
    changed();
  };
  void updates.look();
  setInterval(() => void updates.look(), UPDATE_INTERVAL_MS);
  setInterval(() => void updates.settle(), SETTLE_MS);
}
