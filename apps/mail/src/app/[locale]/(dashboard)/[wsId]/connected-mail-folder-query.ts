import { infiniteQueryOptions } from '@tanstack/react-query';
import {
  type ConnectedMailMessage,
  connectedMailRequest,
} from '@tuturuuu/internal-api';
import type { connectedMailCacheScope } from './connected-mail-accounts';
import type { ConnectedMailFolder } from './mail-source-selection';

export function connectedMailFolderQuery({
  accountId,
  cacheScope,
  folder,
  search = '',
  workspaceId,
}: {
  accountId: string;
  cacheScope: ReturnType<typeof connectedMailCacheScope>;
  folder: ConnectedMailFolder;
  search?: string;
  workspaceId: string;
}) {
  return infiniteQueryOptions({
    queryKey: [...cacheScope, accountId, folder, search] as const,
    staleTime: 30_000,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      connectedMailRequest<{
        messages: ConnectedMailMessage[];
        nextCursor: string | null;
      }>(workspaceId, [accountId, 'messages'], {
        query: { folder, cursor: pageParam, q: search },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
