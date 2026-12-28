import {
  type AppPlace,
  isAtHome,
  isHome,
  isLauncherLink,
  mayStayOpen,
  placeOf,
} from './app-place.ts';
import { type Identity, sameIdentity } from './identity.ts';

/** The last look of a page that was closed. Kept in memory only. */
export type Picture = object;

/** One web page in the window. The window code supplies the real one. */
export interface AppPage {
  url(): string;
  load(url: string): void;
  /** False while a link is loading, after a failure, or if loading hangs. */
  isSettled(): boolean;
  /** Loads again, unsaved text or not: the person has changed. */
  reload(): void;
  /** Resolves once the page has drawn its content, or cannot. */
  drawn(): Promise<void>;
  /** Puts this page in front. */
  show(): void;
  /** Loads out of sight. Resolves once it has loaded, or cannot. */
  loadHidden(url: string): Promise<void>;
  /** What the page looks like now, or null when there is no picture. */
  picture(): Promise<Picture | null>;
  /** Closes at once, unsaved text included. */
  close(): void;
  /** Closes unless the page holds unsaved text. */
  closeIfSaved(): void;
}

const HOVER_DELAY_MS = 120;
/** The front page has this long to itself before other apps load ahead. */
const AHEAD_DELAY_MS = 1_000;
const NEXT_AHEAD_MS = 100;
/**
 * Most of the time goes by waiting for the server. Measured: with four at once
 * all apps are ready in 12 s instead of 19 s, six gain nothing more, and the
 * page in front stays as smooth as with none.
 */
const AHEAD_TOGETHER = 4;
/** An open app takes about this much memory. */
const APP_MB = 250;
/** A page that must close and does not answer is closed after this long. */
const ANSWER_LIMIT_MS = 3_000;

type Entry = {
  page: AppPage;
  /** The sign-in this page was loaded with. Undefined while uncertain. */
  identity: Identity | null | undefined;
  /** Shows an earlier person until its next document arrives. */
  outdated: boolean;
  drawn: boolean;
  /** It has been in front, so "back" may return to it. */
  seen: boolean;
  /** Asked to make room, and still open because of unsaved text. */
  asked: boolean;
};

/** Where an app was when it had to make room for others. */
type Left = { url: string; workspace: string | null; picture: Picture | null };

/** A page the person asked for, still loading behind the current one. */
type Awaited = {
  entry: Entry;
  /** The address asked for; the page may be on its way there. */
  url: string;
  leaving: Entry;
  /** Another page of the same app is open there and may hold unsaved text. */
  replaces?: boolean;
  /** The page being left was already asked about its unsaved text. */
  asked: boolean;
};

type Options = {
  createPage(): AppPage;
  /** Memory in MB that the app may still use; below zero one app must go. */
  spareMemory(): number;
  /** Addresses of apps to load before anyone asks, the most used first. */
  ahead?(): readonly string[];
  /** Loading this app changes nothing that anyone would notice. */
  mayLoadAhead(place: AppPlace): boolean;
  /** A first visit is loading behind the current app. */
  onWaiting?(waiting: boolean): void;
  /** The last look of the app being opened. Null: take it away. */
  onPicture?(picture: Picture | null): void;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

/**
 * Keeps visited apps open, so returning to one shows it as it was left.
 *
 * A kept page is shown only while the sign-in it was loaded with is still the
 * current one. Any doubt about the sign-in means an ordinary page load.
 */
export class KeptApps {
  /** Most recently used first. */
  #entries: Entry[] = [];
  #active: Entry | null = null;
  #waiting: Awaited | null = null;
  /** Loading because the pointer rests on its link. */
  #hovered: Entry | null = null;
  /** Loading because they are used often. */
  readonly #ahead = new Set<Entry>();
  /** Apps loaded ahead for this person and workspace, whatever came of it. */
  #tried = new Set<string>();
  #triedFor = '';
  #left = new Map<string, Left>();
  #hover: unknown = null;
  #tending: unknown = null;
  #stopped = false;
  /** Only the screens of the app itself are wanted: this Mac is chosen. */
  #away = false;
  /** Undefined while unknown, null when signed out. */
  #identity: Identity | null | undefined;
  readonly #createPage: () => AppPage;
  readonly #spareMemory: () => number;
  readonly #aheadUrls: () => readonly string[];
  readonly #mayLoadAhead: (place: AppPlace) => boolean;
  #waitingShown = false;
  readonly #tellPicture: (picture: Picture | null) => void;
  readonly #tellWaiting: (waiting: boolean) => void;
  readonly #setTimer: (run: () => void, ms: number) => unknown;
  readonly #clearTimer: (timer: unknown) => void;

  constructor(options: Options) {
    this.#createPage = options.createPage;
    this.#spareMemory = options.spareMemory;
    this.#aheadUrls = options.ahead ?? (() => []);
    this.#mayLoadAhead = options.mayLoadAhead;
    this.#tellPicture = options.onPicture ?? (() => {});
    this.#tellWaiting = options.onWaiting ?? (() => {});
    this.#setTimer = options.setTimer ?? setTimeout;
    this.#clearTimer =
      options.clearTimer ??
      ((timer) => clearTimeout(timer as NodeJS.Timeout | undefined));
  }

  get active(): AppPage | null {
    return this.#active?.page ?? null;
  }

  /** The workspace in use. Meet and the list of apps do not name one. */
  get workspace(): string | null {
    for (const { page } of this.#entries) {
      const workspace = placeOf(page.url())?.workspace;
      if (workspace) return workspace;
    }
    return null;
  }

  get size(): number {
    return this.#entries.length;
  }

  /** Opens the first page. */
  start(url: string): void {
    const entry = this.#add();
    this.#active = entry;
    entry.seen = true;
    entry.page.show();
    entry.page.load(url);
    void entry.page.drawn().then(() => {
      entry.drawn = true;
      this.#tendSoon();
    });
  }

  /** Something the person asked for is on its way. */
  get isWaiting(): boolean {
    return this.#waiting !== null;
  }

  /**
   * The person went to a screen of the app itself. The page in front stays for
   * later, but a call ends; then the app used before it is next in line.
   * Until `comeBack`, nothing loads that this person has not opened.
   */
  leave(): void {
    this.#away = true;
    this.#cancelHover();
    this.#stopWaiting();
    // Also what loads now. Nobody has typed in a page that was never shown.
    for (const entry of [...this.#entries])
      if (!entry.seen) this.#remove(entry);
    this.#tried.clear();
    const active = this.#active;
    const app = active && placeOf(active.page.url())?.app;
    if (!active || !app || mayStayOpen(app)) return;
    const before = this.#entries.find(
      (entry) => entry !== active && entry.seen && this.#belongs(entry)
    );
    this.#active = null;
    if (before) this.#putInFront(before);
    this.#letGo(active);
  }

  /** The person goes on with the website, where they were or at this address. */
  comeBack(url: string | null): void {
    if (this.#away) this.#tendSoon();
    this.#away = false;
    if (url !== null) this.open(url);
  }

  /** Nobody is signed in any more, so no page of the website stays open. */
  clear(): void {
    this.#cancelHover();
    this.#stopWaiting();
    this.#left.clear();
    this.#active = null;
    for (const entry of [...this.#entries]) this.#remove(entry);
  }

  /** The window is gone. */
  stop(): void {
    this.#stopped = true;
    this.#cancelHover();
    if (this.#tending !== null) this.#clearTimer(this.#tending);
    this.#left.clear();
  }

  /** An allowed address from the menu, a link into the app, or a popup. */
  open(url: string): void {
    const active = this.#active;
    if (!active) this.start(url);
    else if (!this.#goTo(active, url, false)) active.page.load(url);
  }

  /**
   * A page is about to leave for an allowed address. Returns true when another
   * page takes it over, so the asking page must stay as it is.
   */
  navigate(from: AppPage, url: string): boolean {
    const active = this.#active;
    if (active && from === active.page) return this.#goTo(active, url, true);
    this.#cancelHover();
    return false;
  }

  #goTo(leaving: Entry, url: string, asked: boolean): boolean {
    this.#cancelHover();
    // The same click again: it is on its way.
    if (this.#waiting?.url === url) return true;
    this.#stopWaiting();
    const here = placeOf(leaving.page.url());
    const there = placeOf(url);
    // A page of an older sign-in is replaced, not kept.
    if (!here || !there || !sameIdentity(leaving.identity, this.#identity))
      return false;
    // Pages of the old workspace close once the new one is really showing.
    if (here.app === there.app || isOtherWorkspace(here, there)) return false;
    const kept = this.#find(there);
    if (kept) {
      const replaces = isHome(url) && !isAtHome(kept.page);
      if (replaces) {
        // What it shows now is another page, which must not pass for Home.
        kept.drawn = false;
        kept.page.load(url);
      } else if (there.deep && kept.page.url() !== url) kept.page.load(url);
      this.#arrive({ entry: kept, url, leaving, asked, replaces });
      return true;
    }
    // Leaving a page that may not stay open is an ordinary page load.
    if (!mayStayOpen(here.app)) return false;
    const entry = this.#add();
    // An app that had to make room opens where it was, not at its start.
    const last = there.deep ? undefined : this.#leftAt(there);
    const left = last && isHome(url) && !isHome(last.url) ? undefined : last;
    entry.page.load(left?.url ?? url);
    this.#arrive({ entry, url, leaving, asked });
    if (left?.picture) this.#tellPicture(left.picture);
    return true;
  }

  /** True when this address opens beside the page, so nothing on it is lost. */
  staysOpen(from: AppPage, url: string): boolean {
    const here = placeOf(from.url());
    const there = placeOf(url);
    return Boolean(
      from === this.#active?.page &&
      sameIdentity(this.#active.identity, this.#identity) &&
      here &&
      there &&
      here.app !== there.app &&
      mayStayOpen(here.app) &&
      !isOtherWorkspace(here, there)
    );
  }

  /** The pointer rests on a link. Launcher links load ahead, one at a time. */
  hover(from: AppPage, url: string): void {
    this.#cancelHover();
    if (this.#away || !url || !isLauncherLink(url)) return;
    if (from !== this.#active?.page) return;
    const here = placeOf(from.url());
    const there = placeOf(url);
    if (!here || !there || here.app === there.app) return;
    if (isOtherWorkspace(here, there) || !this.#mayLoadAhead(there)) return;
    this.#hover = this.#setTimer(() => {
      this.#hover = null;
      if (!this.#identity || this.#find(there)) return;
      const last = this.#hovered;
      // The pointer moved on before that one was ready.
      if (last && last !== this.#waiting?.entry) this.#remove(last);
      this.#hovered = this.#loadAhead(url, there);
      // It is wanted more than apps used long ago.
      this.#entries = [
        ...this.#entries.slice(0, 1),
        this.#hovered,
        ...this.#entries.slice(1, -1),
      ];
    }, HOVER_DELAY_MS);
  }

  /**
   * Loads an app nobody has asked for. It stays hidden, so the web app does not
   * take it for a visit, and it draws only once it is chosen.
   */
  #loadAhead(url: string, { app }: AppPlace): Entry {
    const entry = this.#add();
    void entry.page.loadHidden(url).then(() => {
      if (this.#hovered === entry) this.#hovered = null;
      this.#ahead.delete(entry);
      this.#tendSoon(NEXT_AHEAD_MS);
      if (!this.#entries.includes(entry)) return;
      if (entry === this.#active || entry === this.#waiting?.entry) return;
      // Sent on to somewhere else, such as a page about missing access.
      if (placeOf(entry.page.url())?.app !== app) this.#remove(entry);
    });
    return entry;
  }

  #tendSoon(ms = AHEAD_DELAY_MS): void {
    if (this.#stopped) return;
    if (this.#tending !== null) this.#clearTimer(this.#tending);
    this.#tending = this.#setTimer(() => {
      this.#tending = null;
      this.#tend();
    }, ms);
  }

  /** Makes room when memory is short; otherwise loads the next app ahead. */
  #tend(): void {
    const active = this.#active;
    if (!active?.drawn || !this.#identity || this.#waiting) return;
    const spare = this.#spareMemory();
    if (spare < 0) return this.#makeRoom();
    if (this.#away) return;
    const here = placeOf(active.page.url());
    // A call has the computer to itself.
    if (!here || !mayStayOpen(here.app)) return;
    // Those still loading take their memory soon.
    const loading = this.#ahead.size;
    if (loading >= AHEAD_TOGETHER || spare < APP_MB * (loading + 1)) return;
    const { person, session } = this.#identity;
    const scope = JSON.stringify([person, session, this.workspace]);
    if (scope !== this.#triedFor) this.#tried.clear();
    this.#triedFor = scope;
    for (const url of this.#aheadUrls()) {
      const there = placeOf(url);
      if (!there || this.#tried.has(there.app)) continue;
      if (!this.#mayLoadAhead(there)) continue;
      this.#tried.add(there.app);
      if (here.app === there.app || this.#find(there)) continue;
      this.#ahead.add(this.#loadAhead(url, there));
      return this.#tendSoon(NEXT_AHEAD_MS);
    }
  }

  /** Closes the app that was used longest ago and remembers where it was. */
  #makeRoom(): void {
    const entry = this.#entries.findLast(
      (other) => other !== this.#active && !other.asked
    );
    if (!entry) return;
    entry.asked = true;
    const url = entry.page.url();
    const place = placeOf(url);
    const close = (picture: Picture | null) => {
      if (!this.#entries.includes(entry)) return;
      // Someone opened it in the meantime, or it is about to be shown.
      if (!entry.asked || entry === this.#waiting?.entry) return;
      if (place && entry.seen && this.#belongs(entry))
        this.#left.set(place.app, { url, workspace: place.workspace, picture });
      entry.page.closeIfSaved();
      this.#tendSoon();
    };
    const picture = entry.seen ? entry.page.picture() : Promise.resolve(null);
    void picture.then(close, () => close(null));
  }

  #leftAt({ app, workspace }: AppPlace): Left | undefined {
    const left = this.#left.get(app);
    this.#left.delete(app);
    return workspace === null || left?.workspace === workspace
      ? left
      : undefined;
  }

  /** A page now shows another document, or its document changed address. */
  arrived(page: AppPage, newDocument: boolean): void {
    const entry = this.#entries.find((other) => other.page === page);
    if (!entry) return;
    if (newDocument) {
      entry.identity = this.#identity;
      entry.outdated = false;
    }
    if (entry === this.#active) {
      // The connection may be back, or the workspace may be another one.
      if (newDocument) this.#tried.clear();
      this.#tendSoon();
      return this.#settleAround(entry);
    }
    // Meet opens the microphone, so it may only load for someone waiting.
    const app = placeOf(page.url())?.app;
    if (app && !mayStayOpen(app) && entry !== this.#waiting?.entry)
      this.#remove(entry);
  }

  /** True for the page in front and for one the person is waiting for. */
  isWanted(page: AppPage): boolean {
    return page === this.#active?.page || page === this.#waiting?.entry.page;
  }

  /**
   * True for a page that cannot stay behind the one in front, or that makes way
   * for Home. If it holds unsaved text, the person must be asked first.
   */
  mustClose(page: AppPage): boolean {
    const entry = this.#entries.find((other) => other.page === page);
    if (!entry || entry === this.#active) return false;
    if (entry === this.#waiting?.entry && this.#waiting.replaces) return true;
    const app = placeOf(page.url())?.app;
    return !this.#belongs(entry) || Boolean(app && !mayStayOpen(app));
  }

  /** A page behind the front one is of no use any more. */
  drop(page: AppPage): void {
    const entry = this.#entries.find((other) => other.page === page);
    if (entry && entry !== this.#active) this.#remove(entry);
  }

  /** A page is gone already. */
  closed(page: AppPage): void {
    const entry = this.#entries.find((other) => other.page === page);
    if (!entry) return;
    if (entry === this.#active) this.#active = null;
    this.#forget(entry);
  }

  /** The person chose this page, over one still loading or over closing it. */
  stayOn(page: AppPage): void {
    const entry = this.#entries.find((other) => other.page === page);
    if (!entry) return;
    this.comeBack(null);
    this.#stopWaiting();
    // Only the same person is ever asked, so the page is still theirs.
    if (entry !== this.#active) {
      entry.identity = this.#identity;
      entry.drawn = true;
    }
    this.#putInFront(entry);
    // A call may have been in front until now.
    for (const other of [...this.#entries]) {
      const app = placeOf(other.page.url())?.app;
      if (other !== entry && app && !mayStayOpen(app)) this.#letGo(other);
    }
  }

  /** Returns to the app used before this one. False when there is none. */
  back(): boolean {
    const [current, ...others] = this.#entries;
    const before = others.find(({ seen }) => seen);
    if (!current || !before || current !== this.#active) return false;
    if (!sameIdentity(current.identity, this.#identity)) return false;
    const url = before.page.url();
    const there = placeOf(url);
    if (!there || !mayStayOpen(there.app) || !this.#belongs(before))
      return false;
    this.#stopWaiting();
    this.#arrive({ entry: before, url, leaving: current, asked: false });
    return true;
  }

  /** The sign-in is changing. Until it settles, no other page is shown. */
  identityUnknown(): void {
    this.#identity = undefined;
  }

  /** The sign-in settled. A different one closes every kept page. */
  identitySettled(next: Identity | null | undefined, previous?: Identity) {
    // Nothing of an earlier sign-in is remembered.
    if (!sameIdentity(next, previous)) this.#left.clear();
    this.#identity = next;
    const active = this.#active;
    const samePerson = Boolean(next && next.person === previous?.person);
    if (samePerson) this.#loadAgain();
    for (const entry of [...this.#entries]) {
      if (entry === active || sameIdentity(entry.identity, next)) continue;
      // Only the person who wrote a text may be asked about it.
      if (next && entry.identity?.person === next.person) this.#letGo(entry);
      else this.#remove(entry);
    }
    if (active) {
      // The page in front must not go on showing someone who signed out.
      const leftBehind =
        next !== undefined && previous !== undefined && !samePerson;
      if (leftBehind && placeOf(active.page.url())) {
        active.identity = undefined;
        active.outdated = true;
        active.page.reload();
      } else if (next && !active.outdated) active.identity = next;
      this.#settleAround(active);
    }
    this.#finish();
    this.#tendSoon();
  }

  /** A page that arrived while the sign-in was changing is not certain. */
  #loadAgain(): void {
    const waiting = this.#waiting;
    if (!waiting || sameIdentity(waiting.entry.identity, this.#identity))
      return;
    waiting.entry.identity = this.#identity;
    waiting.entry.drawn = false;
    waiting.entry.page.load(waiting.url);
    this.#arrive({ ...waiting });
  }

  #find({ app, workspace }: AppPlace): Entry | null {
    if (!mayStayOpen(app)) return null;
    for (const entry of this.#entries) {
      if (entry === this.#active || !this.#belongs(entry)) continue;
      const place = placeOf(entry.page.url());
      if (place?.app !== app) continue;
      if (workspace === null || place.workspace === workspace) return entry;
    }
    return null;
  }

  /** Kept pages share the sign-in and the workspace of the one in front. */
  #belongs(entry: Entry): boolean {
    const here = this.#active && placeOf(this.#active.page.url());
    const there = placeOf(entry.page.url());
    return Boolean(
      here &&
      sameIdentity(entry.identity, this.#identity) &&
      !(there && isOtherWorkspace(here, there))
    );
  }

  #arrive(waiting: Awaited): void {
    const { entry, leaving } = waiting;
    // It is in front, so it can come back at once.
    leaving.drawn = true;
    this.#waiting = waiting;
    if (entry.drawn) return this.#finish();
    this.#onWaiting(true);
    const drawn = () => {
      if (this.#waiting !== waiting) return;
      entry.drawn = true;
      this.#finish();
    };
    void entry.page.drawn().then(drawn, drawn);
  }

  /** Shows the awaited page, once it has drawn and the sign-in is certain. */
  #finish(): void {
    const waiting = this.#waiting;
    if (!waiting?.entry.drawn) return;
    const { entry, leaving, asked } = waiting;
    if (!sameIdentity(entry.identity, this.#identity)) return;
    this.#waiting = null;
    this.#putInFront(entry);
    this.#onWaiting(false);
    entry.page.show();
    const left = placeOf(leaving.page.url());
    if (left && !mayStayOpen(left.app)) {
      if (asked) this.#remove(leaving);
      else this.#letGo(leaving);
    }
    this.#settleAround(entry);
    this.#tendSoon();
  }

  #putInFront(entry: Entry): void {
    this.#active = entry;
    entry.seen = true;
    entry.asked = false;
    this.#entries = [
      entry,
      ...this.#entries.filter((other) => other !== entry),
    ];
  }

  /** Closes what cannot stay behind the page in front. */
  #settleAround(front: Entry): void {
    // While the sign-in changes, nobody can say whose text would be lost.
    if (this.#identity === undefined) return;
    const here = placeOf(front.page.url());
    const app = here?.app;
    for (const [name, { workspace }] of this.#left)
      if (!here || isOtherWorkspace(here, { ...here, workspace }))
        this.#left.delete(name);
    for (const other of [...this.#entries]) {
      if (other === front) continue;
      if (!this.#belongs(other)) {
        // Nobody has typed in a page that was never shown.
        if (!this.#identity || other === this.#waiting?.entry)
          this.#remove(other);
        else this.#letGo(other);
      } else if (app && placeOf(other.page.url())?.app === app)
        // An address may lead to an app that is open already.
        other.page.closeIfSaved();
    }
  }

  #add(): Entry {
    const entry: Entry = {
      page: this.#createPage(),
      identity: this.#identity,
      outdated: false,
      drawn: false,
      seen: false,
      asked: false,
    };
    this.#entries.push(entry);
    return entry;
  }

  #remove(entry: Entry): void {
    this.#forget(entry);
    entry.page.close();
  }

  #forget(entry: Entry): void {
    this.#entries = this.#entries.filter((other) => other !== entry);
    if (this.#hovered === entry) this.#hovered = null;
    this.#ahead.delete(entry);
    if (this.#waiting?.entry === entry) {
      this.#waiting = null;
      this.#onWaiting(false);
    }
  }

  /** Closes a page of the same person, who is asked about unsaved text. */
  #letGo(entry: Entry): void {
    entry.page.closeIfSaved();
    const { app } = placeOf(entry.page.url()) ?? {};
    if (!app || mayStayOpen(app)) return;
    // A call must end even when its page does not answer.
    this.#setTimer(() => {
      if (entry !== this.#active && this.#entries.includes(entry))
        this.#remove(entry);
    }, ANSWER_LIMIT_MS);
  }

  /**
   * Another click came first. The page keeps loading for a later visit, unless
   * it was asked for, or already is, a page that may not stay open.
   */
  #stopWaiting(): void {
    if (!this.#waiting) return;
    const { entry, url } = this.#waiting;
    this.#waiting = null;
    this.#onWaiting(false);
    const mayStay = [url, entry.page.url()].every((address) => {
      const app = placeOf(address)?.app;
      return !app || mayStayOpen(app);
    });
    if (!mayStay) this.#remove(entry);
  }

  #onWaiting(waiting: boolean): void {
    if (waiting === this.#waitingShown) return;
    this.#waitingShown = waiting;
    this.#tellWaiting(waiting);
    if (!waiting) this.#tellPicture(null);
  }

  #cancelHover(): void {
    if (this.#hover !== null) this.#clearTimer(this.#hover);
    this.#hover = null;
  }
}

function isOtherWorkspace(a: AppPlace, b: AppPlace): boolean {
  return (
    a.workspace !== null && b.workspace !== null && a.workspace !== b.workspace
  );
}
