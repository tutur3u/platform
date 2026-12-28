import type { MainNotificationRecord } from './website.ts';

/** Covers server's `private, max-age=15, stale-while-revalidate=15` (30 s). */
const STALE_GUARD_MS = 35_000;

/**
 * What was just marked as read or unread. The website may still answer with the
 * state from before, so for a short time this memory decides.
 */
export class ReadMarks {
  readonly #confirmedRead = new Map<string, { read: boolean; at: number }>();
  readonly #markedAllReadAt = new Map<string, number>();

  confirm(id: string, read: boolean, now: number): void {
    this.#confirmedRead.set(id, { read, at: now });
  }

  markAll(wsId: string | null, now: number): void {
    this.#markedAllReadAt.set(wsId ?? 'all', now);
  }

  effectiveRead(record: MainNotificationRecord, now: number): boolean {
    const confirmed = this.#confirmedRead.get(record.id);
    if (confirmed && now - confirmed.at < STALE_GUARD_MS) return confirmed.read;
    const markedAt = this.markedAtFor(record.wsId, now);
    if (markedAt !== null && Date.parse(record.item.createdAt) <= markedAt)
      return true;
    return record.item.read;
  }

  markedAtFor(wsId: string | null, now: number): number | null {
    const allAt = this.#markedAllReadAt.get('all');
    const wsAt = wsId ? this.#markedAllReadAt.get(wsId) : undefined;
    const validAll =
      allAt !== undefined && now - allAt < STALE_GUARD_MS ? allAt : null;
    const validWs =
      wsAt !== undefined && now - wsAt < STALE_GUARD_MS ? wsAt : null;
    if (validAll === null) return validWs;
    if (validWs === null) return validAll;
    return Math.max(validAll, validWs);
  }

  prune(now: number): void {
    for (const [id, entry] of this.#confirmedRead) {
      if (now - entry.at >= STALE_GUARD_MS) this.#confirmedRead.delete(id);
    }
    for (const [scope, at] of this.#markedAllReadAt) {
      if (now - at >= STALE_GUARD_MS) this.#markedAllReadAt.delete(scope);
    }
  }

  clear(): void {
    this.#confirmedRead.clear();
    this.#markedAllReadAt.clear();
  }
}
