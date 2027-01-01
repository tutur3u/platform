import type { AppId } from '../../shared/apps/list.ts';

export type AppUnread = {
  readonly app: AppId;
  readonly count: number;
};

/** What a look has begun with. The timer is the only one with nobody there. */
export type LookWhy = 'click' | 'focus' | 'timer';

/**
 * Single in-memory source of unread notification counts for the whole app
 * (sidebar, profile menu, Home). Holds numbers only — never notification
 * texts, senders or ids.
 */
export type UnreadSource = {
  /**
   * Total unread count, or null if unknown, signed out, locked, offline,
   * without a window, or while sign-in is changing.
   */
  unread(): number | null;
  /** The same, and null also if it is the number of anybody else. */
  unreadOf(person: string): number | null;
  /**
   * Exact unread count per app (only apps with count > 0) when all unread
   * items fit in memory (total <= 30). Empty array when unread is 0. Null
   * when total > 30, unknown, signed out, locked, offline, without a
   * window, or while sign-in is changing.
   */
  unreadByApp(): readonly AppUnread[] | null;
  /** Subscribe to changes in total or per-app split. Returns unsubscribe. */
  onUnread(listener: () => void): () => void;
  /**
   * Ask for a fresh count. Quiet while locked, offline, without a window,
   * signed out, or while sign-in is changing. Without a click, also if somebody
   * has only just looked.
   */
  refresh(why?: LookWhy): Promise<void>;
};
