import {
  type InfiniteData,
  infiniteQueryOptions,
  type QueryClient,
} from '@tanstack/react-query';
import { retryMailRead } from './mail-read-query';
import {
  listMailThreads,
  type MailThreadsResponse,
  type UpdateMailMessageStatePayload,
} from '@tuturuuu/internal-api';
import { updateThreadPages } from './mail-thread-optimistic';
import {
  getMailThreadsQueryKey,
  getNextMailThreadPage,
  MAIL_THREAD_PAGE_SIZE,
  type MailThreadQueryScope,
} from './mail-thread-query';

import {
  type MailThreadRevision,
  sameThreadRevision,
} from './mail-thread-revision';

/** Apply actions overlapping a list request before its response enters the cache. */
export async function loadMailThreadPage(
  client: QueryClient,
  scope: MailThreadQueryScope,
  page: number
) {
  const cache = client.getMutationCache();
  const startedAfter = cache.getAll().at(-1)?.mutationId ?? 0;
  const pendingAtStart = new Set(
    cache
      .getAll()
      .filter((mutation) => mutation.state.status === 'pending')
      .map((mutation) => mutation.mutationId)
  );
  const result = await listMailThreads(scope.workspaceId, scope.mailboxId, {
    folder: scope.folder,
    folderId: scope.folderId ?? undefined,
    label: scope.label ?? undefined,
    page,
    pageSize: MAIL_THREAD_PAGE_SIZE,
    query: scope.query || undefined,
  });
  let data: InfiniteData<MailThreadsResponse> = {
    pages: [result],
    pageParams: [page],
  };
  for (const mutation of cache.findAll({
    mutationKey: ['mail', scope.workspaceId, scope.mailboxId, 'actions'],
  })) {
    if (
      mutation.state.status !== 'pending' &&
      mutation.state.status !== 'success'
    )
      continue;
    if (
      mutation.mutationId <= startedAfter &&
      !pendingAtStart.has(mutation.mutationId)
    )
      continue;
    const target = mutation.state.variables as
      | {
          action?: UpdateMailMessageStatePayload['action'];
          targetThreadId?: string;
          threadId?: string;
          threadIds?: string[];
          threadRevisions?: Record<string, MailThreadRevision>;
          targetWorkspaceId?: string;
          mailboxId?: string;
        }
      | undefined;
    if (
      !target ||
      (target.targetWorkspaceId &&
        target.targetWorkspaceId !== scope.workspaceId) ||
      (target.mailboxId && target.mailboxId !== scope.mailboxId)
    )
      continue;
    const action =
      mutation.options.mutationKey?.at(-1) === 'viewed-read'
        ? 'mark_read'
        : target.action;
    const ids = new Set(
      target.threadIds ?? [target.targetThreadId ?? target.threadId ?? '']
    );
    ids.delete('');
    // The server archives messages up to its action watermark. A newer inbound
    // message in the same conversation is authoritative and must reappear.
    for (const thread of result.threads) {
      if (
        (action === 'archive' || action === 'trash') &&
        !sameThreadRevision(thread, target.threadRevisions?.[thread.id])
      )
        ids.delete(thread.id);
    }
    if (action && ids.size)
      data = updateThreadPages(
        data,
        ids,
        action,
        scope.folder,
        scope.query ?? ''
      )!;
  }
  return data.pages[0]!;
}

/** The folder view and sidebar intent share pagination and mutation replay. */
export function mailThreadPageQuery(
  client: QueryClient,
  scope: MailThreadQueryScope
) {
  return infiniteQueryOptions({
    getNextPageParam: getNextMailThreadPage,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => loadMailThreadPage(client, scope, pageParam),
    queryKey: getMailThreadsQueryKey(scope),
    staleTime: 30_000,
    retry: retryMailRead,
    retryOnMount: false,
  });
}

export async function prefetchMailThreadPage(
  client: QueryClient,
  scope: MailThreadQueryScope
) {
  const options = mailThreadPageQuery(client, scope);
  await client.prefetchInfiniteQuery(options);
  const cached = client.getQueryCache().find({
    exact: true,
    queryKey: options.queryKey,
  });
  // Keep mounted errors and usable stale data. An unused failed warm-up
  // must not suppress the first real load when the folder opens.
  if (
    cached?.state.status === 'error' &&
    cached.state.fetchStatus === 'idle' &&
    cached.state.data === undefined &&
    cached.getObserversCount() === 0
  ) {
    client.removeQueries({ exact: true, queryKey: options.queryKey });
  }
}
