import {
  type AppPlace,
  isLauncherLink,
  mayStayOpen,
  placeOf,
} from './app-place.ts';
import { type Identity, sameIdentity } from './identity.ts';

/** One web page in the window. The window code supplies the real one. */
export interface AppPage {
  url(): string;
  load(url: string): void;
  /** Loads again, unsaved text or not: the person has changed. */
  reload(): void;
  /** Resolves once the page has drawn its content, or cannot. */
  drawn(): Promise<void>;
  /** Puts this page in front. */
  show(): void;
  /** Closes at once, unsaved text included. */
  close(): void;
  /** Closes unless the page holds unsaved text. */
  closeIfSaved(): void;
}

const HOVER_DELAY_MS = 120;
const UNUSED_PRELOAD_MS = 30_000;
/** A page that must close and does not answer is closed after this long. */
const ANSWER_LIMIT_MS = 3_000;

type Entry = {
  page: AppPage;
  /** The sign-in this page was loaded with. Undefined while uncertain. */
  identity: Identity | null | undefined;
  /** Shows an earlier person until its next document arrives. */
  outdated: boolean;
  drawn: boolean;
};

/** A page the person asked for, still loading behind the current one. */
type Awaited = {
  entry: Entry;
  /** The address asked for; the page may be on its way there. */
  url: string;
  leaving: Entry;
  /** The page being left was already asked about its unsaved text. */
  asked: boolean;
};

type Options = {
  createPage(): AppPage;
  /** The page in front and the ones kept behind it. */
  maxOpen: number;
  /** A first visit is loading behind the current app. */
  onWaiting?(waiting: boolean): void;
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
  #preload: { entry: Entry; timer: unknown } | null = null;
  #hover: unknown = null;
  /** Undefined while unknown, null when signed out. */
  #identity: Identity | null | undefined;
  readonly #createPage: () => AppPage;
  readonly #maxOpen: number;
  #waitingShown = false;
  readonly #tellWaiting: (waiting: boolean) => void;
  readonly #setTimer: (run: () => void, ms: number) => unknown;
  readonly #clearTimer: (timer: unknown) => void;

  constructor(options: Options) {
    this.#createPage = options.createPage;
    this.#maxOpen = options.maxOpen;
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
    entry.page.show();
    entry.page.load(url);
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
      if (there.deep && kept.page.url() !== url) kept.page.load(url);
      this.#arrive({ entry: kept, url, leaving, asked });
      return true;
    }
    // Leaving a page that may not stay open is an ordinary page load.
    if (!mayStayOpen(here.app)) return false;
    const entry = this.#add();
    entry.page.load(url);
    this.#arrive({ entry, url, leaving, asked });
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
    if (!url || from !== this.#active?.page || !isLauncherLink(url)) return;
    const here = placeOf(from.url());
    const there = placeOf(url);
    if (!here || !there || here.app === there.app) return;
    if (!mayStayOpen(there.app) || isOtherWorkspace(here, there)) return;
    this.#hover = this.#setTimer(() => {
      this.#hover = null;
      if (!this.#identity || this.#find(there)) return;
      this.#dropPreload();
      const entry = this.#add();
      entry.page.load(url);
      this.#preload = {
        entry,
        timer: this.#setTimer(() => this.#dropPreload(), UNUSED_PRELOAD_MS),
      };
    }, HOVER_DELAY_MS);
  }

  /** A page now shows another document, or its document changed address. */
  arrived(page: AppPage, newDocument: boolean): void {
    const entry = this.#entries.find((other) => other.page === page);
    if (!entry) return;
    if (newDocument) {
      entry.identity = this.#identity;
      entry.outdated = false;
    }
    if (entry === this.#active) return this.#settleAround(entry);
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
   * True for a page that cannot stay behind the one in front. If it holds
   * unsaved text, the person must be asked before it closes.
   */
  mustClose(page: AppPage): boolean {
    const entry = this.#entries.find((other) => other.page === page);
    if (!entry || entry === this.#active) return false;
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
    this.#stopWaiting();
    // Only the same person is ever asked, so the page is still theirs.
    if (entry !== this.#active) entry.identity = this.#identity;
    this.#putInFront(entry);
    // A call may have been in front until now.
    for (const other of [...this.#entries]) {
      const app = placeOf(other.page.url())?.app;
      if (other !== entry && app && !mayStayOpen(app)) this.#letGo(other);
    }
  }

  /** Returns to the app used before this one. False when there is none. */
  back(): boolean {
    const [current, before] = this.#entries;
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
    if (this.#preload?.entry === entry) {
      this.#clearTimer(this.#preload.timer);
      this.#preload = null;
    }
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
    this.#onWaiting(false);
    this.#putInFront(entry);
    entry.page.show();
    const left = placeOf(leaving.page.url());
    if (left && !mayStayOpen(left.app)) {
      if (asked) this.#remove(leaving);
      else this.#letGo(leaving);
    }
    this.#settleAround(entry);
    for (const old of this.#entries.slice(this.#maxOpen))
      old.page.closeIfSaved();
  }

  #putInFront(entry: Entry): void {
    this.#active = entry;
    this.#entries = [
      entry,
      ...this.#entries.filter((other) => other !== entry),
    ];
  }

  /** Closes what cannot stay behind the page in front. */
  #settleAround(front: Entry): void {
    // While the sign-in changes, nobody can say whose text would be lost.
    if (this.#identity === undefined) return;
    const app = placeOf(front.page.url())?.app;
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
    if (this.#preload?.entry === entry) {
      this.#clearTimer(this.#preload.timer);
      this.#preload = null;
    }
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

  #dropPreload(): void {
    const preload = this.#preload;
    if (!preload) return;
    this.#clearTimer(preload.timer);
    this.#preload = null;
    if (
      preload.entry !== this.#active &&
      preload.entry !== this.#waiting?.entry
    )
      this.#remove(preload.entry);
  }

  #onWaiting(waiting: boolean): void {
    if (waiting === this.#waitingShown) return;
    this.#waitingShown = waiting;
    this.#tellWaiting(waiting);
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
