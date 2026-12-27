import type { NotificationWorkspace } from '../../shared/notifications/calls.ts';
import type { WebFor } from '../account-web.ts';
import type { Identity } from '../identity.ts';

export type NotificationsStoreHost = {
  webFor: WebFor;
  /** Who is signed in now. Undefined if cookies cannot be read. */
  person(): Promise<Identity | null | undefined>;
  isLocked(): boolean;
  isOffline(): boolean;
  isHere(): boolean;
  workspaces(): readonly NotificationWorkspace[];
  clock?: () => number;
};
