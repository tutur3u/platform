/** The one unsaved draft of a feature. */
export interface DraftPlace<T> {
  read(): T | null;
  keep(draft: T): void;
  drop(): void;
}

interface Kept {
  readonly workspaceId: string;
  readonly feature: string;
  readonly draft: unknown;
}

/**
 * What was typed and not saved, for when a screen goes away without the person
 * asking: the session ends, or the workspace leaves the list. Each account sees
 * only its own drafts, each in its own workspace. They are in memory only and
 * must reach neither the phone's storage nor a log.
 */
export class UnsavedDrafts {
  private readonly accounts = new Map<string, Map<string, Kept>>();

  /** `T` belongs to `feature`: nothing else reads or writes there. */
  place<T>(
    userId: string,
    workspaceId: string,
    feature: string
  ): DraftPlace<T> {
    const at = { workspaceId, feature };
    const key = JSON.stringify([workspaceId, feature]);
    return {
      read: () => (this.accounts.get(userId)?.get(key)?.draft as T) ?? null,
      keep: (draft) => {
        const own = this.accounts.get(userId) ?? new Map<string, Kept>();
        this.accounts.set(userId, own.set(key, { ...at, draft }));
      },
      drop: () => {
        this.accounts.get(userId)?.delete(key);
      },
    };
  }

  /** The workspaces where `feature` has a draft of this account. */
  workspacesOf(userId: string, feature: string): readonly string[] {
    return [...(this.accounts.get(userId)?.values() ?? [])]
      .filter((kept) => kept.feature === feature)
      .map(({ workspaceId }) => workspaceId);
  }

  /** Whether signing out would lose text of this account. */
  has(userId: string): boolean {
    return (this.accounts.get(userId)?.size ?? 0) > 0;
  }

  /** The person signed out. */
  forget(userId: string): void {
    this.accounts.delete(userId);
  }
}
