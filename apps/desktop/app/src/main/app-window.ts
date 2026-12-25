import type { BaseWindow, WebContents } from 'electron';
import type { BarItem } from './app-bar.ts';
import type { AppUse } from './app-use.ts';
import type { Lumen } from './lumen/lumen.ts';
import type { PendingLogin } from './oauth.ts';
import type { Strings } from './strings.ts';
import type { Desk } from './this-mac/desk.ts';
import type { FirstStart } from './this-mac/first-start.ts';
import type { Notes } from './this-mac/notes.ts';
import type { ThisMac } from './this-mac/this-mac.ts';

export type AppWindow = {
  window: BaseWindow;
  open(url: string): void;
  openApp(app: BarItem): void;
  /** The screens of this Mac; the menu brings them to the front first. */
  desk(): Desk;
  /** Lumen has another state, or another view. */
  lumenChanged(): void;
  reload(): void;
  back(): void;
  forward(): void;
  /**
   * A page of Meet is open, perhaps behind Lumen. Only such a page may use the
   * microphone, so there is no call without one.
   */
  isInCall(): boolean;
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
  /** Only the first page is there now, or no longer. */
  choosing(isChoosing: boolean): void;
  /** The person kept the window open when it was about to close. */
  stayed(): void;
  /** Quits the app and opens it again. */
  restart(): void;
  /** A link that opened the app. */
  initialUrl?: string;
};
