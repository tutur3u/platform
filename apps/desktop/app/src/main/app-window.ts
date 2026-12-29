import type { BaseWindow, View, WebContents } from 'electron';
import type { Mode } from '../shared/theme/look.ts';
import type { BarItem } from './app-bar.ts';
import type { BarFold } from './bar-fold.ts';
import type { AppUse } from './app-use.ts';
import type { AppsWindow } from './apps/calls.ts';
import type { PinFile } from './apps/pin-file.ts';
import type { HomeInWindow } from './home/start.ts';
import type { Libraries } from './libraries/libraries.ts';
import type { Lumen } from './covers.ts';
import type { PendingLogin } from './oauth.ts';
import type { OwnPages } from './pages/own-pages.ts';
import type { SideLists } from './side/lists.ts';
import type { OverPages, SettingsPages } from './pages/settings-pages.ts';
import type { Strings } from './strings.ts';
import type { Desk } from './this-mac/desk.ts';
import type { FirstStart } from './this-mac/first-start.ts';
import type { Notes } from './this-mac/notes.ts';
import type { ThisMac } from './this-mac/this-mac.ts';

export type AppWindow = {
  window: BaseWindow;
  canQuitForUpdate?(): boolean;
  /** Without a person. With `install`, that ends the app instead of a quit. */
  quitForUpdate?(arm?: () => boolean, install?: () => void): Promise<void>;
  /**
   * Because the person asked for it, so the window may ask about unsaved text.
   * `install` runs once it has closed, and never if they stay.
   */
  closeForUpdate?(install: () => void): boolean;
  /** A small view that lies over the pages and leaves the rest of them free. */
  notices?: {
    add(view: View): void;
    remove(view: View): void;
    /** Gives the keyboard back to the page. */
    leave(): void;
  };
  acceptsQuestions?(): boolean;
  recentLumen?(): boolean;
  open(url: string): void;
  openApp(app: BarItem): void;
  /**
   * Opens this address of our website. Exactly it, or else the app as the
   * person has left it.
   */
  openAt(address: string, isExact: boolean): void;
  /** What the Apps page may ask of the window. */
  apps: AppsWindow;
  /** Other apps are in the bar now, or in another order. */
  drawBar(): void;
  /** Whether the planner behind the window answers. It brings nothing forward. */
  planner?: Pick<Desk, 'ready' | 'healthy'>;
  /** The screens of this Mac; the menu brings them to the front first. */
  desk(): Desk;
  /** Lumen or the app's own pages have another state, or another view. */
  coverChanged(): void;
  /** Settings or the search box opened, can be seen now, or has closed. */
  settingsChanged(): void;
  /**
   * Opens the search over all apps, or closes it. By its key not in Lumen, which
   * has a use of its own for it.
   */
  openSearch(byKeys: boolean): void;
  /** The person has Lumen in front of them. */
  lumenInFront(): boolean;
  reload(): void;
  back(): void;
  forward(): void;
  /** The person sees this page, or waits for it to open. */
  isWanted(contents: WebContents): boolean;
  /** Resolves once the page is in front; false when it never will be. */
  inFront(contents: WebContents): Promise<boolean>;
};

export type AppWindowOptions = {
  locale: string;
  text: Strings;
  pendingLogin: PendingLogin;
  /** Which apps this person opens most. */
  use: AppUse;
  thisMac: ThisMac;
  notes: Notes;
  firstStart: FirstStart;
  /** Null in an app without it. */
  lumen: Lumen | null;
  /** False: something is still being written, and the person waits for it. */
  mayClose?(unattended?: boolean, isQuitting?: boolean): Promise<boolean>;
  /** The app's own pages. Null in an app without them. */
  pages: OwnPages | null;
  /** The list that the page in front gives to the sidebar. */
  side?: SideLists | undefined;
  /** Settings, over all of it. Only an app with its own pages has it. */
  settings: SettingsPages | null;
  /** The search over all apps, and whether somebody has turned it on. */
  search?: { pages: OverPages; isOn(): boolean } | null;
  /** The app's own Home of the account, once somebody has turned it on. */
  home?: HomeInWindow | undefined;
  /** The apps in the bar. Without the app's own pages nobody can change them. */
  pins?: PinFile | undefined;
  /** Only the first page is there now, or no longer. */
  choosing(isChoosing: boolean): void;
  /** The libraries of the account. Without them it is only "Online". */
  libraries?: Libraries | null;
  /** Whether the sidebar is folded. Without it, that lasts until the end. */
  fold?: BarFold;
  /** The whole app is light, dark, or as the system says. */
  setMode(mode: Mode): void;
  /** Called whenever "This Mac" mode changes in the window. */
  onHere?(here: boolean): void;
  /** A link that opened the app. */
  initialUrl?: string;
};
