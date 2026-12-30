/** The one unsaved draft of a feature. */
export interface DraftPlace<T> {
  read(): T | null;
  keep(draft: T): void;
  drop(): void;
}

/**
 * What was typed and not saved, for when a screen goes away without the person
 * asking: the session ends, or the workspace leaves the list. Each account sees
 * only its own drafts, each in its own workspace. They are in memory only and
 * must reach neither the phone's storage nor a log.
 */
export class UnsavedDrafts {
  private readonly accounts = new Map<string, Map<string, unknown>>();

  /** `T` belongs to `feature`: nothing else reads or writes there. */
  place<T>(
    userId: string,
    workspaceId: string,
    feature: string
  ): DraftPlace<T> {
    const key = JSON.stringify([workspaceId, feature]);
    return {
      read: () => (this.accounts.get(userId)?.get(key) as T) ?? null,
      keep: (draft) => {
        const own = this.accounts.get(userId) ?? new Map<string, unknown>();
        this.accounts.set(userId, own.set(key, draft));
      },
      drop: () => {
        this.accounts.get(userId)?.delete(key);
      },
    };
  }

  /** The person signed out. */
  forget(userId: string): void {
    this.accounts.delete(userId);
  }
}
