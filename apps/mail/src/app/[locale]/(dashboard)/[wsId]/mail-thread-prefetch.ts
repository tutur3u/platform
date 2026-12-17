import type { QueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { mailThreadDetailQuery } from './mail-thread-detail-query';

/**
 * Bounds for warming thread detail data ahead of a click. Prefetch only writes
 * the JSON detail into the query cache: it never mounts the message renderer,
 * so remote images and tracking pixels load only when a thread is opened, and
 * it never calls the read-state mutation.
 */
export const MAIL_PREFETCH_LIMITS = {
  /** Unread rows from the top of the loaded list warmed while idle. */
  unreadRows: 8,
  /** Prefetch requests in flight at once, intent included. */
  concurrency: 2,
  /** Prefetched details retained; older inactive ones are evicted first. */
  retainedDetails: 24,
  /** A cached detail younger than this is not fetched again. */
  freshForMs: 60_000,
  /** Prefetch pauses this long after the server answers 429 or 503. */
  pauseAfterLimitMs: 60_000,
  /** Pointer rest before a hovered row is prefetched. */
  hoverDelayMs: 100,
} as const;

type IdleHandle = { cancel: () => void };
export type IdleScheduler = (work: () => void) => IdleHandle;

export const scheduleMailIdle: IdleScheduler = (work) => {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    const id = window.requestIdleCallback(work, { timeout: 2_000 });
    return { cancel: () => window.cancelIdleCallback(id) };
  }
  const id = setTimeout(work, 200);
  return { cancel: () => clearTimeout(id) };
};

type NetworkInformationLike = { saveData?: boolean; effectiveType?: string };

/** Prefetch is skipped on hidden tabs, Save-Data and 2G connections. */
export function canPrefetchMail() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    return false;
  const connection =
    typeof navigator === 'undefined'
      ? undefined
      : (navigator as Navigator & { connection?: NetworkInformationLike })
          .connection;
  if (connection?.saveData) return false;
  return !['slow-2g', '2g'].includes(connection?.effectiveType ?? '');
}

// Shared per QueryClient so a fresh scope cannot restart a rate-limited burst.
const pausedUntil = new WeakMap<QueryClient, number>();
const retained = new WeakMap<QueryClient, Array<[string, string]>>();

function isLimitError(error: unknown) {
  return (
    error instanceof InternalApiError &&
    (error.status === 429 || error.status === 503)
  );
}

export interface MailThreadPrefetcher {
  /** Warms ids while the browser is idle, after anything already queued. */
  idle: (ids: string[]) => void;
  /** Warms one id now (hover, focus, press) ahead of the idle queue. */
  intent: (id: string) => void;
  /** Drops queued work; requests already in flight finish into the cache. */
  cancel: () => void;
}

export function createMailThreadPrefetcher({
  client,
  workspaceId,
  mailboxId,
  canPrefetch = canPrefetchMail,
  scheduleIdle = scheduleMailIdle,
  now = Date.now,
}: {
  client: QueryClient;
  workspaceId: string;
  mailboxId: string;
  canPrefetch?: () => boolean;
  scheduleIdle?: IdleScheduler;
  now?: () => number;
}): MailThreadPrefetcher {
  let queue: string[] = [];
  let inFlight = 0;
  let idleHandle: IdleHandle | null = null;
  const options = (threadId: string) =>
    mailThreadDetailQuery(client, workspaceId, mailboxId, threadId);

  const needsFetch = (threadId: string) => {
    const state = client.getQueryState(options(threadId).queryKey);
    if (state?.fetchStatus === 'fetching') return false;
    return (
      !state?.dataUpdatedAt ||
      now() - state.dataUpdatedAt >= MAIL_PREFETCH_LIMITS.freshForMs
    );
  };

  const remember = (threadId: string) => {
    const keyOf = (box: string, id: string) =>
      mailThreadDetailQuery(client, workspaceId, box, id).queryKey;
    const entries = (retained.get(client) ?? []).filter(
      ([box, id]) => box !== mailboxId || id !== threadId
    );
    entries.push([mailboxId, threadId]);
    while (entries.length > MAIL_PREFETCH_LIMITS.retainedDetails) {
      const index = entries.findIndex(([box, id]) => {
        const query = client
          .getQueryCache()
          .find({ exact: true, queryKey: keyOf(box, id) });
        return !query || query.getObserversCount() === 0;
      });
      if (index < 0) break;
      const [[box, id]] = entries.splice(index, 1) as [[string, string]];
      client.removeQueries({ exact: true, queryKey: keyOf(box, id) });
    }
    retained.set(client, entries);
  };

  const blocked = () =>
    !canPrefetch() || (pausedUntil.get(client) ?? 0) > now();

  const run = (threadId: string) => {
    inFlight += 1;
    client
      .fetchQuery({
        ...options(threadId),
        retry: false,
        staleTime: MAIL_PREFETCH_LIMITS.freshForMs,
      })
      .then(() => remember(threadId))
      .catch((error: unknown) => {
        if (!isLimitError(error)) return;
        pausedUntil.set(client, now() + MAIL_PREFETCH_LIMITS.pauseAfterLimitMs);
        queue = [];
      })
      .finally(() => {
        inFlight -= 1;
        pump();
      });
  };

  function pump() {
    if (blocked()) {
      queue = [];
      return;
    }
    while (inFlight < MAIL_PREFETCH_LIMITS.concurrency && queue.length) {
      const threadId = queue.shift()!;
      if (needsFetch(threadId)) run(threadId);
    }
  }

  return {
    idle(ids) {
      if (blocked()) return;
      const fresh = [...new Set(ids)].filter((id) => id && !queue.includes(id));
      if (!fresh.length) return;
      queue.push(...fresh);
      idleHandle?.cancel();
      idleHandle = scheduleIdle(() => {
        idleHandle = null;
        pump();
      });
    },
    intent(threadId) {
      if (!threadId || blocked()) return;
      queue = [threadId, ...queue.filter((id) => id !== threadId)];
      pump();
    },
    cancel() {
      queue = [];
      idleHandle?.cancel();
      idleHandle = null;
    },
  };
}

/** The idle prefetch set: neighbors of the open thread first, then unread rows. */
export function mailPrefetchCandidates(
  threads: Array<{ id: string; unreadCount: number }>,
  openThreadId: string | null
) {
  const index = openThreadId
    ? threads.findIndex((thread) => thread.id === openThreadId)
    : -1;
  const neighbors =
    index < 0
      ? []
      : [threads[index + 1]?.id, threads[index - 1]?.id].filter(
          (id): id is string => Boolean(id)
        );
  const unread = threads
    .filter((thread) => thread.unreadCount > 0 && thread.id !== openThreadId)
    .slice(0, MAIL_PREFETCH_LIMITS.unreadRows)
    .map((thread) => thread.id);
  return [...new Set([...neighbors, ...unread])];
}
