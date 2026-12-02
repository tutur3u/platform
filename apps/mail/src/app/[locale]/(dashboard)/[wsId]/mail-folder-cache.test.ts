import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { MAIL_READ_TIMEOUT_CODE } from '@/lib/mail/read-timeout-contract';
import { afterEach, expect, it, vi } from 'vitest';
import { connectedMailFolderQuery } from './connected-mail-folder-query';
import {
  mailThreadPageQuery,
  prefetchMailThreadPage,
} from './mail-thread-page-query';

const api = vi.hoisted(() => ({
  listMailThreads: vi.fn(),
  connectedMailRequest: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => api);

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

afterEach(() => {
  client.clear();
  vi.resetAllMocks();
});

it('reuses a prefetched managed folder page on navigation and on return', async () => {
  const page = {
    threads: [],
    pagination: { page: 1, pageSize: 40, total: 0, hasMore: false },
  };
  api.listMailThreads.mockResolvedValue(page);
  const scope = {
    workspaceId: 'ws',
    mailboxId: 'managed',
    folder: 'sent',
  } as const;

  await prefetchMailThreadPage(client, scope);
  const visited = await client.fetchInfiniteQuery(
    mailThreadPageQuery(client, scope)
  );
  await client.fetchInfiniteQuery(
    mailThreadPageQuery(client, { ...scope, folder: 'inbox' })
  );
  const returned = await client.fetchInfiniteQuery(
    mailThreadPageQuery(client, scope)
  );

  expect(returned).toBe(visited);
  expect(visited.pages).toEqual([page]);
  expect(api.listMailThreads).toHaveBeenCalledTimes(2);
});

it('loads a managed folder on first visit after a failed warm-up', async () => {
  const scope = {
    workspaceId: 'ws',
    mailboxId: 'managed',
    folder: 'sent',
  } as const;
  const page = {
    threads: [],
    pagination: { page: 1, pageSize: 40, total: 0, hasMore: false },
  };
  const timeout = new InternalApiError(
    'Synthetic timeout',
    504,
    MAIL_READ_TIMEOUT_CODE
  );
  api.listMailThreads
    .mockRejectedValueOnce(timeout)
    .mockResolvedValueOnce(page);

  await prefetchMailThreadPage(client, scope);
  const observer = new InfiniteQueryObserver(
    client,
    mailThreadPageQuery(client, scope)
  );
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().data?.pages).toEqual([page])
    );
    expect(api.listMailThreads).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
  }
});

it('warms the connected first page within the selected actor and account', async () => {
  const page = { messages: [], nextCursor: 'page-2' };
  api.connectedMailRequest.mockResolvedValue(page);
  const scope = {
    workspaceId: 'ws',
    cacheScope: ['connected-mail', 'ws', 'actor-a'] as const,
    accountId: 'connected',
    folder: 'archive',
  } as const;
  await client.prefetchInfiniteQuery(connectedMailFolderQuery(scope));

  const visited = await client.fetchInfiniteQuery(
    connectedMailFolderQuery(scope)
  );
  expect(visited.pages).toEqual([page]);
  expect(api.connectedMailRequest).toHaveBeenCalledExactlyOnceWith(
    'ws',
    ['connected', 'messages'],
    { query: { folder: 'archive', cursor: undefined, q: '' } }
  );
  await client.fetchInfiniteQuery(
    connectedMailFolderQuery({
      ...scope,
      cacheScope: ['connected-mail', 'ws', 'actor-b'],
    })
  );
  await client.fetchInfiniteQuery(
    connectedMailFolderQuery({ ...scope, accountId: 'second-account' })
  );
  expect(api.connectedMailRequest).toHaveBeenCalledTimes(3);
});
