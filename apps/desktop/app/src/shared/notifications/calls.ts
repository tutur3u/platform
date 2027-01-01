export const NOTIFICATION_PAGE_SIZE = 30;
export const NOTIFICATION_MAX_BATCH = 30;

export type NotificationFilter = 'unread' | 'all';

export type NotificationApp =
  | 'tasks'
  | 'mail'
  | 'chat'
  | 'track'
  | 'workspaces'
  | 'account';

export type NotificationWorkspace = {
  readonly id: string;
  readonly name: string;
  readonly personal: boolean;
};

/**
 * What the Notifications page sees for one row. Raw `data`, `email`,
 * `entityId`, `entityType`, `actionTaken` and `wsId` stay in main.
 */
export type NotificationItem = {
  /** Null for cached last-look rows, which cannot be opened or ticked off. */
  readonly id: string | null;
  readonly type: string;
  readonly app: NotificationApp;
  /** Sanitized plain text, cut to length; may be empty for last-look rows. */
  readonly title: string;
  readonly description: string;
  readonly createdAt: string;
  readonly read: boolean;
  readonly needsAction: boolean;
  /** True when main knows a safe first-party target for this id. */
  readonly canOpen: boolean;
  /** Opaque per-session key for stacking repeated events, never raw ids. */
  readonly groupKey: string | null;
  readonly actorName: string | null;
  readonly workspaceName: string | null;
};

export type NotificationsPage = {
  readonly filter: NotificationFilter;
  readonly wsId: string | null;
  readonly items: readonly NotificationItem[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly fetchedAt: number;
  readonly isLastLook: boolean;
};

export type NotificationsReason =
  | 'ready'
  | 'signed-out'
  | 'offline'
  | 'locked'
  | 'unsure';

export type NotificationsState = {
  readonly canRead: boolean;
  readonly reason: NotificationsReason;
  readonly workspaces: readonly NotificationWorkspace[];
  readonly activeWsId: string | null;
  readonly initial: NotificationsPage | null;
  /** Only while it can be read. The same as before: nothing was forgotten. */
  readonly round?: number;
};

export type SetReadResult = {
  readonly updated: readonly string[];
  readonly failed: readonly string[];
};

export type NotificationsCalls = {
  state: {
    given: Record<string, never>;
    answer: NotificationsState;
  };
  load: {
    given: {
      filter: NotificationFilter;
      wsId?: string | null;
      offset?: number;
      refresh?: boolean;
      /** Somebody has clicked for it, so it may renew the sign-in. */
      byClick?: boolean;
    };
    /** Null: not without a click. What the page shows stays as it is. */
    answer: NotificationsPage | null;
  };
  setRead: {
    given: {
      ids: readonly string[];
      read: boolean;
    };
    answer: SetReadResult;
  };
  markAllRead: {
    given: {
      wsId?: string | null;
    };
    answer: { readonly marked: true; readonly wsId: string | null };
  };
  open: {
    given: { readonly id: string } | { readonly target: 'settings' | 'web' };
    answer: { readonly opened: true };
  };
};

export type NotificationsCall = keyof NotificationsCalls;
