import type { AppId } from '../../shared/apps/list.ts';

export type AppUnread = {
  readonly app: AppId;
  readonly count: number;
};

/**
 * Single in-memory source of unread notification counts for the whole app
 * (sidebar, profile menu, Home). Holds numbers only — never notification
 * texts, senders or ids.
 */
export type UnreadSource = {
  /**
   * Total unread count, or null if unknown, signed out, locked, offline,
   * on "This Mac", or while sign-in is changing.
   */
  unread(): number | null;
  /**
   * Exact unread count per app (only apps with count > 0) when all unread
   * items fit in memory (total <= 30). Empty array when unread is 0. Null
   * when total > 30, unknown, signed out, locked, offline, on "This Mac",
   * or while sign-in is changing.
   */
  unreadByApp(): readonly AppUnread[] | null;
  /** Subscribe to changes in total or per-app split. Returns unsubscribe. */
  onUnread(listener: () => void): () => void;
  /**
   * Ask for a fresh count. Quiet while locked, offline, on "This Mac",
   * signed out, or while sign-in is changing.
   */
  refresh(byHand?: boolean): Promise<void>;
};
