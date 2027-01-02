import type { AppId, OpenId } from './list.ts';

/** What the Apps page and the bar show. */
export type AppsState = {
  /** Null until it is known. Then the bar is still empty. */
  signedIn: boolean | null;
  /** Somebody signed in has chosen this Mac: what is here opens here. */
  here: boolean;
  /** The apps in the bar, in their order. */
  pins: readonly AppId[];
  /** The app in front, if it is one of the list. */
  open: AppId | null;
  /** Tasks or events are on this Mac, or may be: the planner can't be read. */
  hasOwn: boolean;
  /** The apps with a page of their own here, whoever is signed in. */
  own: readonly AppId[];
  /**
   * With the account chosen: the apps that open there, and still have entries
   * on this Mac, or may have some. The page offers those as well.
   */
  kept: readonly AppId[];
  /** Offline mode is on: only what works on this Mac can open. */
  offline: boolean;
};

/** What a page may ask for. It names an app or a shop; it never sends an address. */
export type AppsCalls = {
  state: { given: Record<never, never>; answer: AppsState };
  /** Shows the app. One that needs an account shows its sign-in page first. */
  open: { given: { app: OpenId }; answer: null };
  /** Shows the app's own page here. Its data is not the account's. */
  openHere: { given: { app: AppId }; answer: null };
  /** After signing in, this app opens. Null when the person chose none. */
  signIn: { given: { app: OpenId | null }; answer: null };
  pin: { given: { app: AppId; on: boolean }; answer: null };
  move: { given: { app: AppId; place: number }; answer: null };
  /** Leaves the page of this Mac for the same app in the account. */
  onlineTasks: { given: Record<never, never>; answer: null };
  onlineTrack: { given: Record<never, never>; answer: null };
  /** Shows this shop on the website. Only Storefront's own page may ask. */
  openShop: { given: { shop: string }; answer: null };
};
export type AppsCall = keyof AppsCalls;

/** These open something: one each, right after a click or key that the main process saw. */
export const AFTER_A_CLICK: readonly AppsCall[] = [
  'open',
  'openHere',
  'openShop',
  'onlineTasks',
  'onlineTrack',
  'signIn',
];
