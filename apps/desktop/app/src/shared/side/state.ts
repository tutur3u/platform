import type { SideList } from './list.ts';

export type SidebarState = {
  active: string | null;
  signedIn: boolean;
  /** What is in front is of this Mac, and not of a library of the account. */
  here: boolean;
  /** The apps of this Mac or of the account. Without it, as `here` says. */
  pins?: 'out' | 'in';
  /** The name of the account's library, perhaps written by other people. */
  library: string;
  /** An address that holds its picture, or the logo. */
  picture: string;
  /** The app in front saves on this Mac. Null: it does not, or none is there. */
  saves: 'mac' | null;
  /** Offline mode is on. */
  offline: boolean;
  /** The other library is on its way. */
  leaving: boolean;
  folded: boolean;
  /** Folded, the button that opens it stands on the page beside it. */
  outside: boolean;
  automatic: boolean;
  width: number;
  maxWidth: number;
  /** The window fills the screen, so its buttons are away. */
  full: boolean;
  waiting: boolean;
  /** A new version, for the round button. */
  update?: {
    look: 'busy' | 'ready' | 'failed' | 'available';
    share: number | null;
    label: string;
  } | null;
  /** Who is signed in. The name comes from the account: only ever as text. */
  profile: { name: string; initials: string; badge: string } | null;
  look: Record<string, string>;
};

/** The list of the open app. Every word in it is only ever drawn as text. */
export type SideState = {
  app: string | null;
  /** Comes back with everything that is done in this list. */
  number: number;
  list: SideList | null;
  /** The app has not said yet what it shows. */
  isComing: boolean;
  /** False: the person went back to the usual sidebar, or no app has a list. */
  isShown: boolean;
};
