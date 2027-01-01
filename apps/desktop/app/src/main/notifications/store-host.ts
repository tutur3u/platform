import type { NotificationWorkspace } from '../../shared/notifications/calls.ts';
import type { WebFor } from '../account-web.ts';
import type { Identity } from '../identity.ts';

export type NotificationsStoreHost = {
  webFor: WebFor;
  /** Who is signed in now. Undefined if cookies cannot be read. */
  person(): Promise<Identity | null | undefined>;
  /**
   * The sign-in that is active at this moment. Both go on asking about this
   * one, also when another account has become the active one.
   */
  signIn(): {
    /** The next request would renew it. */
    endsSoon(): Promise<boolean>;
    isThere(): Promise<boolean>;
  };
  isLocked(): boolean;
  isOffline(): boolean;
  /** Somebody can see the window now, and the Mac isn't locked. */
  isWatched(): boolean;
  /** Without one, nobody sees a number or a list. */
  hasWindow(): boolean;
  workspaces(): readonly NotificationWorkspace[];
  /** A look that no page has asked for has brought something else. */
  looked?(): void;
  clock?: () => number;
};
