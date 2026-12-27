import type { BaseWindow, Rectangle, View } from 'electron';
import type { Mode } from '../shared/theme/look.ts';
import { barAddress } from './app-bar.ts';
import { BarFold, barWidth } from './bar-fold.ts';
import { BarSlide, placesFor } from './bar-slide.ts';
import { type BarState, type BarView, createBarView } from './bar-view.ts';
import type { Identity } from './identity.ts';
import type { Libraries } from './libraries/libraries.ts';
import { type Library, libraryAddress } from './libraries/list.ts';
import { type LibraryChoice, showLibraries } from './library-menu.ts';
import { isLocked } from './lock/state.ts';
import { NEWS_PLACE } from './news/news-once.ts';
import { createProfile, type ProfilePart } from './profile/profile.ts';
import { SideFrame } from './side/frame.ts';
import type { SideLists } from './side/lists.ts';
import { chosenRows, chosenTextSize } from './theme/theme.ts';
import { TOP_ROOM } from './window-top.ts';

/** From the top left of the library's button to its menu, in the usual size. */
const MENU = { open: 12, folded: 16, y: 44 };

/**
 * Where that button begins. In the folded sidebar, the button that opens the
 * sidebar stands above it, and in full screen both move up.
 */
function libraryTop(scale: number, isFolded: boolean, isFull: boolean): number {
  if (!isFolded) return TOP_ROOM;
  const strip = isFull ? Math.max(TOP_ROOM, 52 * scale) : TOP_ROOM + 40 * scale;
  return strip + 8 * scale;
}

/** What the sidebar shows, and what is open on the website. */
type SidebarState = Omit<BarState, 'library'> & {
  open: { workspace: string | null; page: string | undefined };
};

type Options = Omit<
  Parameters<typeof createBarView>[0],
  'press' | 'profile' | 'rows' | 'hasSearch'
> & {
  window: BaseWindow;
  stage: View;
  /** Without it, what the person chose lasts until the window closes. */
  fold: BarFold | undefined;
  /** Only the first page is there now, or no longer. */
  choosing(isChoosing: boolean): void;
  /** The page beside it has another place now. */
  moved(): void;
  /** Opens a page of the website, with the checks of the window. */
  openPage(url: string): void;
  /** Opens a place in the app's own pages. Null in an app without them. */
  openOwn: ((place: string) => void) | null;
  /** The search over all apps, and whether it has its button now. */
  search?: { isOn(): boolean; open(): void };
  /** The lists of the app's own pages, for those that show them here. */
  side: SideLists | undefined;
  /** The keyboard goes back to what is in front. */
  focus(): void;
  /** The whole app is light, dark, or as the system says. */
  setMode(mode: Mode): void;
  /** The names of the libraries. Without them the account is only "Online". */
  libraries: Libraries | null;
  /** The person wants this Mac, or with false their account as they left it. */
  choose(here: boolean): void;
  /** Called whenever "This Mac" mode changes, or with true when the window closes. */
  onHere?(here: boolean): void;
};

/** The sidebar in its window: how wide it is, and which library it shows. */
export class Sidebar {
  readonly #options: Options;
  readonly #bar: BarView;
  readonly #slide: BarSlide;
  readonly #fold: BarFold;
  readonly #profile: ProfilePart;
  readonly #side: SideFrame | null;
  readonly #stopNames: (() => void) | undefined;
  #state: SidebarState | null = null;
  #peek = false;
  #preview: number | undefined;
  #lastHere: boolean | null = null;

  constructor(options: Options) {
    this.#options = options;
    this.#fold = options.fold ?? new BarFold(null);
    const { window, stage, choosing, moved, openOwn } = options;
    this.#bar = createBarView({
      ...options,
      rows: chosenRows,
      hasSearch: () => options.search?.isOn() === true,
      open: (item) => {
        if (item !== 'chat') this.#side?.opening(item);
        options.open(item);
      },
      profile: (at, byKey) => this.#profile.open(at, byKey),
      press: (button) => {
        if (isLocked()) return;
        if (button === 'fold') this.#turn();
        else if (button === 'auto') {
          this.#fold.toggleHover(this.#size.width);
          this.#peek = false;
          moved();
        } else if (button === 'back') this.#side?.back();
        else if (button === 'library') this.#showLibraries();
        else if (options.search?.isOn()) options.search.open();
      },
    });
    const { ipc } = this.#bar.view.webContents;
    ipc.on('bar:peek', (_event, inside: unknown) => {
      if (typeof inside !== 'boolean' || isLocked()) return;
      if (
        this.#peek === inside ||
        (inside && !this.#fold.automatic(this.#size.width))
      )
        return;
      this.#peek = inside;
      moved();
    });
    ipc.on('bar:resize', (_event, size: unknown, finish: unknown) => {
      if (isLocked() || this.#isFolded || typeof finish !== 'boolean') return;
      if (typeof size !== 'number' || !Number.isFinite(size)) return;
      const width = Math.min(this.#maximum, this.#fold.clamp(size));
      this.#preview = finish ? undefined : width;
      if (finish && width !== this.#effective) this.#fold.resize(width);
      moved();
    });
    stage.addChildView(this.#bar.view);
    this.#profile = createProfile({
      ...{ window, stage, bar: this.#bar.view },
      show: (member) => this.#bar.setProfile(member),
      openWeb: options.openPage,
      openNews: openOwn && (() => openOwn(NEWS_PLACE)),
      openNotifications: openOwn && (() => openOwn('/notifications')),
      openSettings: options.hasPages ? () => options.open('settings') : null,
      now: () => ({
        library: this.#state?.here ? options.text.mac : this.#name,
        isHere: this.#state?.here === true,
        isFolded: this.#isFolded,
      }),
      openLibraries: (at) => this.#showLibraries(at),
      fold: (isFolded) => {
        this.#turn(isFolded);
      },
      setMode: options.setMode,
      // The app has no such mode yet.
      isOffline: () => false,
      focus: options.focus,
      focusRow: () => this.focus(),
    });
    const { side: lists, focus: toPage } = options;
    this.#side = lists
      ? new SideFrame({
          ...{ window, lists, toPage, bar: this.#bar.view.webContents },
          unfold: () => {
            if (!this.#isFolded) return;
            this.#peek = true;
            moved();
          },
        })
      : null;
    this.#slide = new BarSlide(window, this.#bar.view, choosing, moved);
    // The size may have changed before the window says that it is there.
    window.on('enter-full-screen', moved);
    window.on('leave-full-screen', moved);
    this.#stopNames = options.libraries?.onChange(() => {
      if (this.#state) this.update(this.#state);
    });
  }

  // Reserve the icon rail under an overlay. Hover never reflows the editor.
  get #overlay(): boolean {
    const { width } = this.#size;
    return (
      this.#peek ||
      this.#fold.automatic(width) ||
      width - 360 < (224 * this.#textSize) / 100
    );
  }

  get #maximum(): number {
    const space = this.#size.width - (this.#overlay ? 56 : 360);
    return this.#fold.clamp(Math.floor((space * 100) / this.#textSize));
  }

  get #effective(): number {
    return Math.min(this.#preview ?? this.#fold.width, this.#maximum);
  }

  get width(): number {
    return this.#isFolded || this.#overlay
      ? barWidth(true, this.#textSize)
      : Math.round((this.#effective * this.#textSize) / 100);
  }

  /** Keep content above the previous page and below any visible overlays. */
  bringForward(content: View): void {
    const { stage } = this.#options;
    // Electron removes an existing child before applying its new index.
    const menu = this.#profile.menuView();
    const overlay = this.#overlay && !this.#isFolded ? this.#bar.view : null;
    const others = stage.children.filter((child) => child !== content);
    const at = others.findIndex((child) => child === menu || child === overlay);
    stage.addChildView(content, at < 0 ? others.length : at);
  }

  #raiseOverlay(): void {
    const { stage } = this.#options;
    const { view } = this.#bar;
    if (
      this.#overlay &&
      !this.#isFolded &&
      !this.hasMenu &&
      stage.children.at(-1) !== view
    )
      stage.addChildView(view);
  }

  /** Puts it into its place, and says which one the page beside it has. */
  place(): Rectangle {
    const auto = this.#fold.automatic(this.#size.width);
    if (!this.#fold.isFolded(this.#size.width)) this.#peek = false;
    this.#bar.setFolded(this.#isFolded, auto, this.#effective, this.#maximum);
    this.#raiseOverlay();
    this.#bar.setFull(this.#options.window.isFullScreen());
    const { bar, page } = this.#places(this.#slide.share);
    this.#bar.view.setBounds(bar);
    return page;
  }

  /** Where a page goes with this much of the sidebar beside it: 0 to 1. */
  pageBeside(share = this.#slide.share || 1): Rectangle {
    return this.#places(share).page;
  }

  update(state: SidebarState): void {
    this.#state = state;
    this.#raiseOverlay();
    if (state.here !== this.#lastHere) {
      this.#lastHere = state.here;
      this.#options.onHere?.(state.here);
    }
    // The page of the sidebar gets the one name, and no address.
    const { open: _open, ...shown } = state;
    this.#bar.update({ ...shown, library: this.#name });
    // With this Mac chosen, the account hears nothing.
    if (state.signedIn && !state.here) this.#options.libraries?.shown();
    this.#profile.chosen(state.here);
  }

  /** Somebody signs in or out now. Until it has settled, nobody is known. */
  signInChanging(): void {
    this.#profile.unsure();
    // What stands in the list may belong to somebody else from now on.
    this.#options.side?.signInChanging();
  }

  /** `next` is null without an account, and undefined if it can't be read. */
  signInSettled(next: Identity | null | undefined): void {
    this.#profile.belongsTo(next);
    this.#options.side?.signInSettled();
  }

  /** The menu of the person is open, or about to be, and has the keyboard. */
  get hasMenu(): boolean {
    return this.#profile.isOpen();
  }

  showList(page: string): void {
    this.#side?.opening(page);
  }

  setWaiting(waiting: boolean): void {
    this.#bar.setWaiting(waiting);
  }

  /** See `BarSlide.update`. */
  slide(isFirst: boolean, isKnown: boolean, isCovered: boolean): void {
    this.#slide.update(isFirst, isKnown, isCovered);
  }

  draw(): void {
    this.#bar.draw();
  }

  focus(): void {
    this.#bar.view.webContents.focus();
  }

  close(): void {
    if (this.#lastHere !== true) {
      this.#lastHere = true;
      this.#options.onHere?.(true);
    }
    this.#stopNames?.();
    this.#slide.stop();
    this.#bar.close();
  }

  get #size() {
    return this.#options.window.getContentBounds();
  }

  get #textSize(): number {
    return Number(chosenTextSize() ?? 100);
  }

  get #isFolded(): boolean {
    const { width } = this.#size;
    return !this.#peek && this.#fold.isFolded(width);
  }

  #places(share: number) {
    const places = placesFor(this.#size, share, this.width);
    if (this.#overlay && !this.#isFolded) {
      const wide = Math.round((this.#effective * this.#textSize) / 100);
      places.bar = placesFor(this.#size, share, wide).bar;
    }
    return places;
  }

  #turn(folded = !this.#isFolded): void {
    this.#peek = false;
    this.#preview = undefined;
    this.#fold.choose(this.#size.width, folded);
    this.#options.moved();
  }

  /** The one that is open on the website. */
  get #library(): Library | null {
    const word = this.#state?.open.workspace ?? 'personal';
    return this.#options.libraries?.at(word) ?? null;
  }

  get #name(): string {
    return this.#library?.name ?? this.#options.text.online;
  }

  #choose(choice: LibraryChoice): void {
    const { choose, open, openPage } = this.#options;
    if (choice === 'mac') return choose(true);
    // Without an account, the way to one is the sign-in.
    if (!this.#state?.signedIn) return open('user');
    // The one that is open stays as it was left.
    if (choice === 'online' || choice.id === this.#library?.id)
      return choose(false);
    openPage(libraryAddress(choice, this.#state?.open.page ?? ''));
  }

  /** The library that the sidebar names stays the one that is open. */
  #openHome(): void {
    const word = this.#state?.open.workspace ?? 'personal';
    this.#options.openPage(barAddress('platform', word));
  }

  /** Without a place, at the button of the library. */
  #showLibraries(at?: { x: number; y: number }): void {
    if (!this.#state) return;
    const { signedIn, here } = this.#state;
    const { window, text, libraries } = this.#options;
    libraries?.opened();
    const scale = this.#textSize / 100;
    const top = libraryTop(scale, this.#isFolded, window.isFullScreen());
    showLibraries({
      ...{ window, text, signedIn, isHere: here },
      online: libraries
        ? libraries.all.map((library) => ({
            library,
            isCurrent: library.id === this.#library?.id,
            hold: libraries.hold(library),
          }))
        : [],
      isOffline: libraries?.isOffline ?? false,
      openHome: () => this.#openHome(),
      choose: (choice) => this.#choose(choice),
      at: at ?? {
        x: Math.round((this.#isFolded ? MENU.folded : MENU.open) * scale),
        y: Math.round(top + MENU.y * scale),
      },
    });
  }
}
