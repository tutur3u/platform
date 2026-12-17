'use client';

import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { isMailboxForbidden } from './mail-read-query';
import { mailThreadPageQuery } from './mail-thread-page-query';
import type { MailThreadQueryScope } from './mail-thread-query';
import { useMailboxSelection } from './mailbox-selection';

export function useMailThreads(scope: MailThreadQueryScope) {
  const queryClient = useQueryClient();
  const { rejectMailbox } = useMailboxSelection();
  const { mailboxId, folder } = scope;
  const threadsQuery = useInfiniteQuery({
    ...mailThreadPageQuery(queryClient, scope),
    enabled: Boolean(mailboxId),
    refetchInterval: ({ state }) =>
      !isMailboxForbidden(state.error) &&
      // A refetch would bring back a row whose action is still being saved.
      !queryClient.isMutating({
        mutationKey: ['mail', scope.workspaceId, mailboxId, 'actions'],
      }) &&
      (folder === 'inbox' || folder === 'snoozed')
        ? 60_000
        : false,
  });
  const mailboxForbidden = isMailboxForbidden(threadsQuery.error);
  useEffect(() => {
    if (mailboxForbidden && mailboxId) rejectMailbox(mailboxId);
  }, [mailboxForbidden, mailboxId, rejectMailbox]);

  return { threadsQuery, mailboxForbidden };
}
