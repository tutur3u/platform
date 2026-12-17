'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { MailThreadSummary } from '@tuturuuu/internal-api';
import { useEffect, useMemo } from 'react';
import {
  createMailThreadPrefetcher,
  mailPrefetchCandidates,
} from './mail-thread-prefetch';
import { markMailThreadSelected } from './mail-thread-switch-timing';

/**
 * Warms thread details so opening a row renders from cache: hover, focus and
 * press warm that row, and idle time warms the open thread's neighbors and the
 * first unread rows. Changing the mailbox, folder or search scope drops queued
 * work. Prefetched data never marks mail read; the reader marks the thread it
 * shows.
 */
export function useMailThreadPrefetch({
  workspaceId,
  mailboxId,
  scope,
  threads,
  threadId,
  setThreadId,
}: {
  workspaceId: string;
  mailboxId: string | null;
  /** Serialized folder/label/search scope; a change cancels queued work. */
  scope: string;
  threads: MailThreadSummary[];
  threadId: string | null;
  setThreadId: (threadId: string) => unknown;
}) {
  const client = useQueryClient();
  const prefetcher = useMemo(
    () =>
      mailboxId
        ? createMailThreadPrefetcher({ client, workspaceId, mailboxId })
        : null,
    [client, workspaceId, mailboxId, scope]
  );
  useEffect(() => () => prefetcher?.cancel(), [prefetcher]);

  const candidates = mailPrefetchCandidates(threads, threadId).join(',');
  // Cache warming only: nothing renders from this effect, and the reader reads
  // the same query through useQuery.
  useEffect(() => {
    if (candidates) prefetcher?.idle(candidates.split(','));
  }, [prefetcher, candidates]);

  return {
    prefetchThread: (id: string) => prefetcher?.intent(id),
    selectThread: (id: string) => {
      if (id !== threadId) markMailThreadSelected();
      void setThreadId(id);
    },
  };
}
