/** One value with the time it was read. A failed read keeps the last value. */
export interface Reading<T> {
  value: T;
  at: number;
  /** The newest attempt to read it again failed. */
  failed: boolean;
  /** For so long it counts as fresh, if not for the usual time. */
  freshMs?: number;
}

const MAX_KEEP_MS = 60 * 60_000;

/**
 * Readings shared by every viewer of this isolate. Concurrent callers share
 * one read; a failure is not repeated for `backoffMs`, and the last good value
 * is lent for an hour, marked as failed so the page can say how old it is.
 */
export function createReadings(options: {
  ttlMs: number;
  backoffMs: number;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const good = new Map<string, { value: unknown; at: number }>();
  const failedAt = new Map<string, number>();
  const pending = new Map<string, Promise<Reading<unknown> | null>>();

  const lend = (key: string): Reading<unknown> | null => {
    const last = good.get(key);
    return last && now() - last.at < MAX_KEEP_MS
      ? { ...last, failed: true }
      : null;
  };

  return {
    read<T>(key: string, load: () => Promise<T | null>) {
      const last = good.get(key);
      if (last && now() - last.at < options.ttlMs)
        return Promise.resolve({ ...last, failed: false } as Reading<T>);
      const shared = pending.get(key);
      if (shared) return shared as Promise<Reading<T> | null>;
      const failure = failedAt.get(key);
      if (failure !== undefined && now() - failure < options.backoffMs)
        return Promise.resolve(lend(key) as Reading<T> | null);
      const request = Promise.resolve()
        .then(load)
        .catch(() => null)
        .then((value) => {
          if (value === null) {
            failedAt.set(key, now());
            return lend(key);
          }
          failedAt.delete(key);
          const entry = { value: value as unknown, at: now() };
          good.set(key, entry);
          return { ...entry, failed: false };
        })
        .finally(() => pending.delete(key));
      pending.set(key, request);
      return request as Promise<Reading<T> | null>;
    },
    clear() {
      good.clear();
      failedAt.clear();
      pending.clear();
    },
  };
}
