import type { BaseWindow, Rectangle, View, WebContentsView } from 'electron';
import { isAppId } from '../shared/apps/list.ts';
import { appName } from '../shared/apps/words.ts';
import { appLanguage } from './language.ts';
import type { AccountPage } from '../shared/settings.ts';
import { barAddress, EXPAND_ICON } from './app-bar.ts';
import { BarFold, barWidth } from './bar-fold.ts';
import { BarSlide, placesFor } from './bar-slide.ts';
import { type BarState, type BarView, createBarView } from './bar-view.ts';
import { maySignOut } from './chat/unsent-question.ts';
import type { Identity } from './identity.ts';
import type { Libraries } from './libraries/libraries.ts';
import { type Library, libraryAddress } from './libraries/list.ts';
import { type LibraryChoice, showLibraries } from './library-menu.ts';
import { isLocked, onLockNews } from './lock/state.ts';
import { NEWS_PLACE } from './news/news-once.ts';
import type { UnreadSource } from './notifications/unread-source.ts';
import { isOn, isQuiet } from './offline/gate.ts';
import type { OfflinePart } from './offline/start.ts';
import {
  createProfile,
  PROFILE_PAGES,
  type ProfilePart,
  type ProfileStore,
} from './profile/profile.ts';
import { ExpandView } from './side/expand-view.ts';
import { SideFrame } from './side/frame.ts';
import { HintView } from './side/hint-view.ts';
import type { SideLists } from './side/lists.ts';
import { setTitleRoom } from './side/title-room.ts';
import { chosenRows, chosenTextSize } from './theme/theme.ts';
import { fitTopRoom, topRoom, windowButtons } from './top-room.ts';
import { TOP_ROOM } from './window-top.ts';
import { onZoom } from './zoom.ts';

/** Until the sidebar says where the library's button is: from its top left. */
const MENU = { open: 12, y: 44 };
/** From the button to its menu. */
const MENU_GAP = 4;

/** What the sidebar shows, and what is open on the website. */
type SidebarState = Omit<BarState, 'library'> & {
  open: { workspace: string | null; page: string | undefined };
  /** The app itself draws the top bar of the page that is in front. */
  hasOwnTop?: boolean;
};

type Options = Omit<
  Parameters<typeof createBarView>[0],
  'press' | 'profile' | 'rows' | 'hasSearch' | 'hint' | 'toOutside'
> & {
  window: BaseWindow;
  stage: View;
  /** Without it, what the person chose lasts until the window closes. */
  fold: BarFold | undefined;
  /** Only the first page is there now, or no longer. */
  choosing(isChoosing: boolean): void;
  /** The page beside it has another place now. */
  moved(): void;
  /** It is folded now, or open again. */
  folded?(): void;
  /** Opens a page of the website, with the checks of the window. */
  openPage(url: string): void;
  /** The person chose this library of their account, at this address. */
  openLibrary?(url: string): void;
  /** Opens a place in the app's own pages. Null in an app without them. */
  openOwn: ((place: string) => void) | null;
  /** The search over all apps, and whether it has its button now. */
  search?: { isOn(): boolean; open(): void };
  /** The lists of the app's own pages, for those that show them here. */
  side: SideLists | undefined;
  /** The keyboard goes back to what is in front. */
  focus(): void;
  /** "What's new" has something that nobody has seen here. */
  hasNews?(): boolean;
  /** The names of the libraries. Without them the account is only "Online". */
  libraries: Libraries | null;
  /** The name and the picture of the person from the last time. */
  store?: ProfileStore | undefined;
  /** The number of unread notifications. */
  unread?: UnreadSource | undefined;
  /** The person wants this Mac, or with false their account as they left it. */
  choose(here: boolean): void;
  /** Called whenever "This Mac" mode changes, or with true when the window closes. */
  onHere?(here: boolean): void;
  offline?: Pick<OfflinePart, 'ask' | 'toggle'> | undefined;
  /** The page in front, if it has a top bar of its own. */
  topView?(): WebContentsView | null | undefined;
};

/** Until the page of the sidebar has said that the pointer or the keyboard is back. */
const BACK_MS = 150;

/** The sidebar in its window: how wide it is, and which library it shows. */
export class Sidebar {
  readonly #options: Options;
  readonly #bar: BarView;
  readonly #slide: BarSlide;
  readonly #fold: BarFold;
  readonly #profile: ProfilePart;
  readonly #side: SideFrame | null;
  readonly #hint: HintView;
  readonly #expand: ExpandView;
  readonly #stopNames: (() => void) | undefined;
  readonly #stopPictures: (() => void) | undefined;
  #state: SidebarState | null = null;
  #peek = false;
  /** The pointer has left it for the menu, which lies beside it. */
  #isLeft = false;
  #preview: number | undefined;
  #snap = false;
  readonly #stopResize: () => void;
  readonly #stopZoom: () => void;
  #room = TOP_ROOM;
  #lastHere: boolean | null = null;

  constructor(options: Options) {
    this.#options = options;
    this.#fold = options.fold ?? new BarFold(null);
    const { window, stage, choosing, moved, openOwn } = options;
    this.#hint = new HintView(window, stage);
    this.#expand = new ExpandView({
      ...{ stage, icon: EXPAND_ICON, label: () => options.text.sidebar },
      press: (byKey) => {
        this.#turn(false);
        if (byKey) this.#focusOn('fold');
      },
      hint: (button, byKey) =>
        button
          ? this.#hint.show(
              options.text.sidebar,
              { button, beside: null },
              byKey
            )
          : this.#hint.hide(),
      leave: (isBack) => (isBack ? options.focus() : this.#focusOn('library')),
      lost: options.focus,
      failed: () => {
        // Keep the rail button for this window instead of respawning on layout.
        this.#expandFailed = true;
        this.#options.moved();
      },
    });
    this.#bar = createBarView({
      ...options,
      rows: chosenRows,
      hasSearch: () => options.search?.isOn() === true,
      open: (item) => {
        if (item !== 'chat') this.#side?.opening(item);
        options.open(item);
      },
      profile: (at, byKey) => this.#profile.open(at, byKey),
      hint: (text, at, byKey) => {
        if (!at || this.#slide.share !== 1) return this.#hint.hide();
        const { x, y, width } = this.#bar.view.getBounds();
        const button = { ...at, x: at.x + x, y: at.y + y };
        this.#hint.show(text, { button, beside: x + width }, byKey);
      },
      toOutside: () => this.#expand.focus(),
      press: (button, at) => {
        if (isLocked()) return;
        this.#hint.hide();
        if (button === 'fold') this.#turn();
        else if (button === 'auto') {
          this.#fold.toggleHover(this.#size.width);
          this.#peek = false;
          moved();
        } else if (button === 'back') this.#side?.back();
        else if (button === 'library')
          this.#showLibraries(
            at && { x: at.x, y: at.y + at.height + MENU_GAP }
          );
        else if (button === 'offline') options.offline?.ask();
        else if (options.search?.isOn()) options.search.open();
      },
    });
    const { ipc } = this.#bar.view.webContents;
    ipc.on('bar:peek', (_event, inside: unknown) => {
      if (typeof inside !== 'boolean' || isLocked()) return;
      // The menu stands where the open sidebar ends, so that waits for it.
      this.#isLeft = !inside && this.hasMenu;
      if (
        this.#isLeft ||
        this.#peek === inside ||
        (inside && !this.#fold.automatic(this.#size.width))
      )
        return;
      this.#peek = inside;
      moved();
    });
    const cancel = () => {
      if (this.#preview === undefined) return;
      this.#preview = undefined;
      this.#snap = false;
      moved();
    };
    window.on('blur', cancel);
    const stopLock = onLockNews(cancel);
    this.#stopResize = () => {
      window.removeListener('blur', cancel);
      stopLock();
    };
    ipc.on('bar:cancel-resize', cancel);
    ipc.on('bar:resize', (_event, size: unknown, finish: unknown) => {
      if (
        isLocked() ||
        (this.#isFolded && !this.#snap) ||
        typeof finish !== 'boolean'
      )
        return;
      if (typeof size !== 'number' || !Number.isFinite(size)) return;
      this.#hint.hide();
      // The renderer sends logical pixels. Decide before clamping to the open minimum.
      const snap = size < (this.#snap ? 216 : 200);
      const width = Math.min(this.#maximum, this.#fold.clamp(size));
      this.#snap = !finish && snap;
      this.#preview = finish ? undefined : width;
      if (finish && snap) return this.#turn(true);
      if (finish && width !== this.#effective) this.#fold.resize(width);
      moved();
    });
    stage.addChildView(this.#bar.view);
    this.#profile = createProfile({
      ...{ window, stage, bar: this.#bar.view },
      show: (member) => this.#bar.setProfile(member),
      openWeb: options.openPage,
      ...{ store: options.store, unread: options.unread },
      // Offline, the website doesn’t open, so nothing is asked before.
      maySignOut: () => isQuiet() || maySignOut(window),
      openNews: openOwn && (() => openOwn(NEWS_PLACE)),
      openNotifications: openOwn && (() => openOwn('/notifications')),
      openSettings: options.hasPages ? () => options.open('settings') : null,
      openAccount: openOwn && (() => openOwn('/settings/account-security')),
      now: () => ({
        hasNews: options.hasNews?.() === true,
        isOffline: isOn(),
      }),
      turnOffline: options.offline && (() => options.offline?.toggle()),
      isOffline: isQuiet,
      focus: options.focus,
      focusRow: () => this.focus(),
      closed: () => void setTimeout(() => this.#afterMenu(), BACK_MS),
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
    this.#stopZoom = onZoom(() => {
      if (this.#fitTop()) moved();
    });
    // The size may have changed before the window says that it is there.
    window.on('enter-full-screen', moved);
    window.on('leave-full-screen', moved);
    this.#stopNames = options.libraries?.onChange(() => {
      if (this.#state) this.update(this.#state);
    });
    const small = (whole: string) => this.#bar.small(whole);
    this.#stopPictures = options.libraries?.drawWith(small);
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
    this.#expand.raise(content);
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
    const isFolded = this.isFolded;
    if (!isFolded) this.#peek = false;
    if (isFolded !== (this.#lastFolded ?? isFolded)) this.#options.folded?.();
    this.#lastFolded = isFolded;
    this.#bar.setFolded(this.#isFolded, auto, this.#effective, this.#maximum);
    this.#raiseOverlay();
    this.#bar.setFull(this.#options.window.isFullScreen());
    this.#placeExpand();
    const { bar, page } = this.#places(this.#slide.share);
    this.#bar.view.setBounds(bar);
    return page;
  }

  #expandFailed = false;
  #lastFolded: boolean | undefined;

  /** Reserve a separate row only when the page cannot make room itself. */
  get #needsRow(): boolean {
    return (
      !this.#expandFailed &&
      this.#isFolded &&
      this.#slide.share === 1 &&
      !!this.#state &&
      !this.#state.hasOwnTop
    );
  }

  /** One height for the strip, the bar beside it and the window buttons. */
  #fitTop(): boolean {
    const { window, topView } = this.#options;
    const pages = [this.#bar.view, topView?.()];
    fitTopRoom(...pages.map((view) => view?.webContents));
    // Compared with this window's own: another one may have fitted the row.
    if (topRoom() === this.#room) return false;
    this.#room = topRoom();
    window.setWindowButtonPosition?.(windowButtons());
    this.#placeExpand();
    return true;
  }

  #placeExpand(): void {
    const ready =
      !this.#expandFailed && this.#slide.share === 1 && !!this.#state;
    const hasTop = ready && this.#state?.hasOwnTop === true;
    this.#bar.setOutside(hasTop || this.#needsRow);
    setTitleRoom(hasTop && (this.#isFolded || this.#overlay));
    const active = this.#state?.active;
    this.#expand.place(
      ready && this.#isFolded ? this.width : null,
      this.#needsRow
        ? {
            width: this.#size.width - this.width,
            title: () =>
              isAppId(active) ? appName(active, appLanguage()) : 'Tuturuuu',
          }
        : null
    );
  }

  /** Where a page goes with this much of the sidebar beside it: 0 to 1. */
  pageBeside(share = this.#slide.share || 1): Rectangle {
    return this.#places(share).page;
  }

  update(state: SidebarState): void {
    const hadRow = this.#needsRow;
    this.#state = state;
    this.#hint.hide();
    this.#raiseOverlay();
    const grew = this.#fitTop();
    this.#placeExpand();
    if (grew || hadRow !== this.#needsRow) this.#options.moved();
    // Where the apps open, also while a page of the website is visited.
    const isHere = state.pins ? state.pins === 'out' : state.here;
    if (isHere !== this.#lastHere) {
      this.#lastHere = isHere;
      this.#options.onHere?.(isHere);
    }
    // The page of the sidebar gets the one name, and no address.
    const { open: _open, hasOwnTop: _hasOwnTop, ...shown } = state;
    const picture = this.#library ? this.#pictureOf(this.#library) : '';
    this.#bar.update({ ...shown, library: this.#name, picture });
    this.#options.libraries?.staysHere(isHere || state.here);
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

  /** The person has folded it to its icons, or lets it fold by itself. */
  get isFolded(): boolean {
    return this.#fold.isFolded(this.#size.width);
  }

  fold(isFolded: boolean): void {
    if (isFolded !== this.isFolded) this.#turn(isFolded);
  }

  /** A page of the website about the account that is signed in here. */
  openAccount(page: AccountPage): void {
    // Something in Chat may not be sent yet, so this one asks first.
    if (page === 'signOut') this.#profile.signOut();
    else this.#options.openPage(PROFILE_PAGES[page]);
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
    this.#expand.draw();
  }

  focus(): void {
    this.#bar.view.webContents.focus();
  }

  #focusOn(button: 'fold' | 'library'): void {
    if (isLocked()) return;
    this.focus();
    this.#bar.view.webContents.send('bar:focus', button);
  }

  close(): void {
    this.#stopResize();
    this.#stopZoom();
    this.#hint.close();
    this.#expand.close();
    if (this.#lastHere !== true) {
      this.#lastHere = true;
      this.#options.onHere?.(true);
    }
    this.#stopNames?.();
    this.#stopPictures?.();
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
    return this.#snap || (!this.#peek && this.#fold.isFolded(width));
  }

  #places(share: number) {
    const places = placesFor(this.#size, share, this.width);
    if (this.#overlay && !this.#isFolded) {
      const wide = Math.round((this.#effective * this.#textSize) / 100);
      places.bar = placesFor(this.#size, share, wide).bar;
    }
    if (share === 1 && this.#needsRow) {
      places.page.y = topRoom();
      places.page.height = Math.max(0, places.page.height - topRoom());
    }
    return places;
  }

  /** Folds as it would have without the menu, unless somebody is back in it. */
  #afterMenu(): void {
    if (!this.#isLeft || this.hasMenu || this.#options.window.isDestroyed())
      return;
    this.#isLeft = false;
    if (!this.#peek) return;
    this.#peek = false;
    this.#options.moved();
  }

  #turn(folded = !this.#isFolded): void {
    this.#peek = false;
    this.#preview = undefined;
    this.#snap = false;
    this.#fold.choose(this.#size.width, folded);
    this.#options.moved();
  }

  /** The one that is open on the website. */
  get #library(): Library | null {
    const word = this.#state?.open.workspace ?? 'personal';
    return this.#options.libraries?.at(word) ?? null;
  }

  #pictureOf(library: Library): string {
    return this.#options.libraries?.pictureOf(library) ?? '';
  }

  get #name(): string {
    return this.#library?.name ?? this.#options.text.online;
  }

  #choose(choice: LibraryChoice): void {
    const { choose, open, openPage, openLibrary = openPage } = this.#options;
    if (choice === 'mac') return choose(true);
    // Without an account, the way to one is the sign-in.
    if (!this.#state?.signedIn) return open('user');
    // The one that is open stays as it was left.
    if (choice === 'online' || choice.id === this.#library?.id)
      return choose(false);
    openLibrary(libraryAddress(choice, this.#state?.open.page ?? ''));
  }

  /** The library that the sidebar names stays the one that is open. */
  #openHome(): void {
    const word = this.#state?.open.workspace ?? 'personal';
    this.#options.openPage(barAddress('platform', word));
  }

  /** Without a place, at the button of the library. */
  #showLibraries(at?: { x: number; y: number } | null): void {
    if (!this.#state) return;
    const { signedIn, here } = this.#state;
    const { window, text, libraries } = this.#options;
    libraries?.opened();
    const scale = this.#textSize / 100;
    const place = at ?? {
      x: this.#isFolded ? this.width / 2 - 16 * scale : MENU.open * scale,
      y: topRoom() + MENU.y * scale,
    };
    showLibraries({
      ...{ window, text, signedIn, isHere: here },
      online: libraries
        ? libraries.all.map((library) => ({
            library,
            picture: this.#pictureOf(library),
            isCurrent: library.id === this.#library?.id,
            hold: libraries.hold(library),
          }))
        : [],
      isOffline: libraries?.isOffline ?? false,
      openHome: () => this.#openHome(),
      choose: (choice) => this.#choose(choice),
      at: { x: Math.round(place.x), y: Math.round(place.y) },
    });
  }
}
