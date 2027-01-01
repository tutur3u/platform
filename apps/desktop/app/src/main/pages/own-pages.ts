import type { Cover } from '../covers.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { appIn, isApart } from '../../shared/apps/apart.ts';
import { kindAt } from './apart.ts';
import type { SideLists, SidePage } from '../side/lists.ts';
import type { BridgeHost } from './bridge.ts';
import type { OwnCalls } from './own-calls.ts';
import { createPagesView, DRAWN_LIMIT_MS, type PagesView } from './view.ts';

/** The app's own pages: the Apps page, and each app that has a page here. */
export type OwnPages = Cover & {
  /** What the bar marks while they are in front. */
  readonly item: string;
  chatDemand(): Promise<() => boolean>;
  startForChat(
    current: () => boolean,
    start: (active: () => boolean) => Promise<boolean>
  ): Promise<boolean>;
  /** Which page is open, or null while none is. */
  readonly place: string | null;
  /** What the page in front gives to the sidebar. */
  readonly side: SideLists;
  /** Whether this app has a page here. */
  has(app: string): boolean;
  /** Where they open, or go now if they are open. */
  go(place: string): void;
  /** False if there is nothing to go back to. */
  back(): boolean;
  /** Settings lies over them, or no longer does. */
  setBehind(isBehind: boolean): void;
  /**
   * If the page of this app is there, it ends and is loaded anew, so that none
   * of what it knew stays in its memory. Only for one that keeps nothing.
   */
  loadAnew(item: string): void;
  /**
   * Another project of Lumen opens now. A document keeps the one that it found
   * first, so it ends, and Chat opens at its list. Save before this.
   */
  otherProject(): void;
  /** Something on this Mac changed, so the page asks again. */
  changed(reason?: 'account' | 'changing'): void;
  /** False if something typed could not be saved. The page then says so. */
  save(updating?: boolean): Promise<boolean>;
  /**
   * Another planner. The page goes first, so none of it reaches the next one,
   * and the app opens at its list. One that opens meanwhile waits for the end.
   */
  renew(change: () => Promise<unknown>): Promise<void>;
  close(): Promise<void>;
};

export const PLACE = /^\/[\w-]+(?:\/[\w-]+)*$/;
/** A page that is lost comes back by itself, but not again and again. */
const AGAIN_MS = 10_000;

/** Lumen's engine is not connected to these pages yet. */
export const NO_ENGINE: Omit<BridgeHost, 'samples'> = {
  version: '0.6.5',
  engine: () => null,
  isOpen: () => !isLocked(),
  maySend: () => false,
  mayLetOut: async () => false,
};

export function createOwnPages(host: {
  /** The apps that the build has found. */
  apps: readonly string[];
  colour: string;
  calls: OwnCalls;
  /** The lists beside the pages, which other pages of the app give too. */
  side: SideLists;
  /** Opens a link in the person's browser. The app checks the address. */
  openLink(url: string): void;
  /** Something isn't saved. True: the person leaves anyway. */
  leaves(): boolean;
  /** The same before the window closes. It can wait for the answer. */
  closes(): Promise<boolean>;
  /** View, state or `item` changed. */
  changed(): void;
}): OwnPages {
  let state: Cover['state'] = 'closed';
  /** Where the page is, as it says itself. It may refuse to leave. */
  let place = '/apps';
  /** Chosen while it was loading. */
  let next: string | null = null;
  /** The other app that the page was told to go to, until it leaves this one. */
  let going: string | null = null;
  let shown: PagesView | null = null;
  let isBehind = false;
  let isDrawn = false;
  /** Counts the places asked for. Only the last one counts. */
  let turn = 0;
  let limit: NodeJS.Timeout | undefined;
  let { colour } = host;
  let lostAt = Number.NEGATIVE_INFINITY;
  /** The planner is changing until then. */
  let changing: Promise<unknown> = Promise.resolve();
  /** Unlock or a change of account during loading needs a refresh. */
  let missed = false;
  /** It has to forget, but was still loading. */
  let isStale = false;
  let isFront = false;
  let epoch = 0;
  let promotion = Promise.withResolvers<void>();
  const leave = () => {
    epoch++;
    promotion.resolve();
    promotion = Promise.withResolvers<void>();
  };
  const { side } = host;
  /** These pages, as one that can give the list. */
  const sidePage: SidePage = {
    isNumbered: false,
    ask: () => shown?.sendSide(null),
    tell: (event) => shown?.sendSide(event),
  };

  const changed = (reason?: 'account' | 'changing') => {
    if (reason) {
      // Drop the previous person's UI even when a lock covers the page.
      shown?.send('pages:clear', 'account');
      if (isLocked() || reason === 'changing') return;
      if (state === 'starting') missed = true;
    }
    if (state === 'open') shown?.send('pages:change');
  };
  // A locked app answers nothing, so the page asks again once it is open. It is
  // only hidden until then, so it drops the text that the app keeps for it. Also
  // while it loads: it may have asked for one already.
  onLockNews(() => {
    if (isLocked()) return shown?.send('pages:clear');
    missed = state === 'starting';
    changed();
  });

  const itemOf = (at: string) => at.split('/')[1] ?? '';
  const tellSide = () =>
    side.at(sidePage, isFront ? itemOf(next ?? place) : null);
  const news = () => {
    tellSide();
    host.changed();
  };
  const make = (): PagesView => {
    const mine = createPagesView({
      kind: 'apps',
      colour,
      bridge: NO_ENGINE,
      own: host.calls,
      side: {
        heard: (app, what, value) => side.heard(sidePage, app, what, value),
        gone: () => side.gone(sidePage),
      },
      passing: false,
      leaves: host.leaves,
      openLink: host.openLink,
      toOld() {},
      moved(to) {
        if (shown !== mine || !PLACE.test(to) || to === place) return;
        leave();
        if (itemOf(to) !== itemOf(place)) going = null;
        place = to;
        news();
      },
      lost() {
        if (shown !== mine) return;
        state = 'failed';
        const isNew = Date.now() - lostAt > AGAIN_MS;
        lostAt = Date.now();
        if (isNew) return void open();
        clearTimeout(limit);
        // Nothing more comes, so nothing may wait for it.
        isDrawn = true;
        news();
      },
    });
    mine.setBehind(isBehind);
    return mine;
  };
  /**
   * The window waits for the page from now on, but not for ever: a page that is
   * still loading by then is shown as it is. Gives what ends the wait.
   */
  const wait = (mine: PagesView) => {
    turn += 1;
    const asked = turn;
    isDrawn = false;
    clearTimeout(limit);
    const end = () => {
      if (shown !== mine || asked !== turn || isDrawn) return;
      clearTimeout(limit);
      isDrawn = true;
      news();
    };
    limit = setTimeout(end, DRAWN_LIMIT_MS);
    return end;
  };
  const tellGo = (mine: PagesView, to: string) => {
    going = itemOf(to) === itemOf(place) ? null : to;
    mine.send('pages:go', to);
  };
  const turnTo = async (mine: PagesView, to: string) => {
    const end = wait(mine);
    tellGo(mine, to);
    await mine.drawn(itemOf(to));
    end();
  };
  const open = async () => {
    if (state === 'open' || state === 'starting') return;
    state = 'starting';
    const mine = (shown ??= make());
    const end = wait(mine);
    news();
    await changing;
    if (shown !== mine) return;
    const isThere = await mine.show(place);
    if (shown !== mine || state !== 'starting') return;
    state = isThere ? 'open' : 'failed';
    if (isThere) void mine.drawn(itemOf(next ?? place)).then(end);
    else end();
    const to = next;
    if (next !== null) {
      if (isThere) tellGo(mine, next);
      else place = next;
      next = null;
    }
    // Its first document may have been told already, and goes now.
    if (isStale && isThere) mine.loadAnew(to ?? going);
    isStale = false;
    // Locked again by now: then the next unlock tells it.
    if (missed && !isLocked()) changed();
    missed = false;
    news();
  };

  const close = async () => {
    leave();
    const last = shown;
    clearTimeout(limit);
    shown = null;
    next = null;
    going = null;
    missed = false;
    isStale = false;
    state = 'closed';
    // Nothing comes from it any more, so the window may not wait for it.
    isDrawn = true;
    await last?.close();
  };

  return {
    side,
    async startForChat(current, start) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const front = await this.chatDemand();
        let interrupted = false;
        const active = () => {
          if (!current() || !front()) interrupted = true;
          return !interrupted;
        };
        if (!active()) return false;
        if (await start(active)) return true;
        // Only renew interrupted demand, never retry an actual launch failure.
        if (!interrupted || !current()) return false;
      }
      return false;
    },
    async chatDemand() {
      const mine = epoch;
      if (!isFront && !isDrawn && shown) await promotion.promise;
      return () =>
        epoch === mine &&
        isFront &&
        !isBehind &&
        state === 'open' &&
        itemOf(next ?? place) === 'chat';
    },
    setShown(is) {
      if (isFront && !is) leave();
      const returned = is && !isFront;
      isFront = is;
      if (is) promotion.resolve();
      if (returned && itemOf(place) === 'chat') changed();
      tellSide();
    },
    left() {
      leave();
      going = null;
      isFront = false;
      tellSide();
    },
    get view() {
      return shown?.view ?? null;
    },
    get state() {
      return state;
    },
    get isDrawn() {
      return isDrawn;
    },
    get item() {
      return itemOf(next ?? place);
    },
    get place() {
      return state === 'open' ? place : null;
    },
    has: (app) => host.apps.includes(app),
    open,
    go(to) {
      // Settings and the search box have views of their own.
      if (!PLACE.test(to) || kindAt(`#${to}`) !== 'apps') return;
      // The page itself knows whether it is there, and whether it may leave.
      if (state === 'open' && shown) void turnTo(shown, to);
      else if (state === 'starting') next = to;
      // An app opens again where the person has left it.
      else if (state === 'closed' || to !== `/${itemOf(place)}`) place = to;
    },
    back: () => state === 'open' && (shown?.back() ?? false),
    setBehind(is) {
      const returned = isBehind && !is;
      if (!isBehind && is) leave();
      isBehind = is;
      shown?.setBehind(is);
      if (returned && isFront && itemOf(place) === 'chat') changed();
    },
    loadAnew(item) {
      if (itemOf(place) !== item) return;
      // The step to another page would go with the document that hears of it.
      if (state === 'open') shown?.loadAnew(going);
      else if (state === 'starting') isStale = true;
    },
    otherProject() {
      const at = next ?? place;
      const isChat = itemOf(at) === 'chat';
      if (state === 'closed' || state === 'failed') {
        // An address of the last project leads nowhere in this one.
        if (isChat) place = '/chat';
        return;
      }
      // These documents never ask Lumen anything.
      if (isApart(appIn(`#${at}`))) return;
      if (state === 'starting') {
        isStale = true;
        if (isChat) next = '/chat';
        return;
      }
      shown?.loadAnew(going);
      if (isChat && shown) void turnTo(shown, '/chat');
    },
    changed,
    save: async (updating = false) =>
      state === 'open' && shown
        ? shown.save(updating)
        : !updating || state === 'closed',
    async renew(change) {
      place = `/${itemOf(next ?? place)}`;
      // What is opened from now on waits, also while the last page closes.
      const done = close().then(() => {
        news();
        return change();
      });
      changing = done.catch(() => {});
      await done;
    },
    async mayClose() {
      if (state !== 'open' || !shown) return true;
      return (await shown.save()) || (await host.closes());
    },
    focus() {
      const contents = shown?.view.webContents;
      if (contents && !contents.isDestroyed()) contents.focus();
    },
    setColour(next) {
      colour = next;
      shown?.view.setBackgroundColor(next);
    },
    close,
  };
}
