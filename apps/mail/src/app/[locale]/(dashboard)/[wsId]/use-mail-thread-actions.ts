'use client';

import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query';
import {
  bulkUpdateMailThreads,
  type MailThreadDetail,
  type MailThreadSummary,
  updateMailThreadState,
} from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  reconcileMailWhenIdle,
  waitForMailBackgroundReads,
} from './mail-action-coordination';
import type { MailFolder } from './mail-folders';
import { isStaleMailboxAccessError } from './mail-read-query';
import {
  getMailArchiveBehavior,
  nextMailThreadId,
} from './mail-reading-preferences';
import {
  type OptimisticContext,
  restoreMailThreads,
  snapshotMailThreads,
} from './mail-thread-optimistic';

import {
  type MailThreadRevision,
  threadRevision,
} from './mail-thread-revision';
import {
  holdMailAction,
  isMailActionHeld,
  MailActionUndone,
  saveHeldMailAction,
  watchPageLeave,
} from './mail-undo-window';

export { updateThreadPages } from './mail-thread-optimistic';

type ThreadAction = Parameters<typeof updateMailThreadState>[3]['action'];
type BulkAction = 'archive' | 'mark_read' | 'trash';

/** Actions that take an open conversation out of its folder. */
const LEAVES_FOLDER = new Set<ThreadAction>(['archive', 'restore', 'trash']);

/**
 * Archive and Delete wait for an Undo before they are written. Undo then has
 * nothing to reverse, so every message keeps the archived, trashed and read
 * state it had.
 */
const HOLDS = new Set<ThreadAction>(['archive', 'trash']);

/** How long the action waited, within the day the server accepts. */
const heldForMs = (since: number) =>
  Math.min(Math.max(0, Date.now() - since), 86_400_000);

/** A conversation already in Archive or Trash has nowhere to move. */
function movesNothing(action: ThreadAction, folder: MailFolder) {
  if (action === 'trash') return folder === 'trash';
  return action === 'archive' && (folder === 'archive' || folder === 'trash');
}

export type MailSyncState = 'idle' | 'syncing' | 'synced' | 'failed';

export function useMailThreadActions({
  activeMailboxId,
  closeThread,
  folder,
  invalidateMailbox,
  onStaleMailbox,
  reopenThread,
  selectedThreads,
  setSelectedThreads,
  threadId,
  threads,
  workspaceId,
}: {
  activeMailboxId: string | null;
  closeThread: () => void;
  folder: MailFolder;
  invalidateMailbox: () => Promise<void>;
  onStaleMailbox?: () => void;
  reopenThread: (threadId: string) => void;
  selectedThreads: Set<string>;
  setSelectedThreads: (threads: Set<string>) => void;
  threadId: string | null;
  threads: MailThreadSummary[];
  workspaceId: string;
}) {
  const t = useTranslations('mail');
  const queryClient = useQueryClient();
  const [syncStates, setSyncStates] = useState<Record<string, MailSyncState>>(
    {}
  );
  const setSyncState = (
    scope: { mailboxId: string; targetWorkspaceId: string },
    state: MailSyncState
  ) => {
    setSyncStates((current) => ({
      ...current,
      [`${scope.targetWorkspaceId}/${scope.mailboxId}`]: state,
    }));
  };
  const actionKey = ['mail', workspaceId, activeMailboxId, 'actions'];
  const pendingActions = useMutationState({
    filters: {
      mutationKey: actionKey,
      status: 'pending',
      predicate: (mutation) =>
        mutation.options.mutationKey?.at(-1) !== 'viewed-read',
    },
    select: (mutation) =>
      (mutation.state.variables ?? {}) as {
        threadId?: string;
        targetThreadId?: string;
        threadIds?: string[];
      },
  });
  const inFlight = useRef(new Set<string>());
  const operations = useRef(new Map<string, number>());
  const operationScope = `${workspaceId}/${activeMailboxId}`;
  const beginOperation = () =>
    operations.current.set(
      operationScope,
      (operations.current.get(operationScope) ?? 0) + 1
    );
  const settleOperation = async () => {
    const remaining = Math.max(
      0,
      (operations.current.get(operationScope) ?? 1) - 1
    );
    operations.current.set(operationScope, remaining);
    if (!remaining) {
      operations.current.delete(operationScope);
      if (activeMailboxId)
        reconcileMailWhenIdle(
          queryClient,
          workspaceId,
          activeMailboxId,
          invalidateMailbox
        );
    }
  };
  const [heldThreadId, setHeldThreadId] = useState<string | null>(null);
  // An action that only waits for an Undo does not block the list's controls.
  const actionsPending = pendingActions.some(
    (variables) =>
      heldThreadId === null || variables.targetThreadId !== heldThreadId
  );
  const actionPending = pendingActions.some(
    (variables) =>
      Object.keys(variables).length === 0 ||
      variables.threadId === threadId ||
      variables.targetThreadId === threadId ||
      Boolean(threadId && variables.threadIds?.includes(threadId))
  );
  const selectedThreadIdRef = useRef(threadId);
  selectedThreadIdRef.current = threadId;
  // Moving on saves the held action: another folder or mailbox, leaving Mail,
  // or opening the same conversation again.
  useEffect(
    () => () => saveHeldMailAction(),
    [workspaceId, activeMailboxId, folder]
  );
  useEffect(() => {
    if (isMailActionHeld(threadId)) saveHeldMailAction();
  }, [threadId]);

  const snapshot = (ids: Set<string>, action: ThreadAction) =>
    snapshotMailThreads({
      queryClient,
      activeMailboxId,
      workspaceId,
      ids,
      action,
      folder,
      threads,
    });
  const restore = (context: OptimisticContext | null | undefined) =>
    restoreMailThreads(queryClient, context);

  const captureRevisions = (ids: string[]) => {
    const revisions: Record<string, MailThreadRevision> = {};
    for (const id of ids) {
      const thread = threads.find((row) => row.id === id);
      if (thread) {
        revisions[id] = threadRevision(thread);
        continue;
      }
      const detail = queryClient.getQueryData<MailThreadDetail>([
        'mail',
        workspaceId,
        activeMailboxId,
        'thread',
        id,
      ]);
      const latest = detail?.messages.at(-1);
      if (detail && latest) {
        revisions[id] = threadRevision({
          ...detail.thread,
          latestMessageId: latest.id,
        });
      }
    }
    return revisions;
  };

  const stateMutation = useMutation({
    mutationKey: [...actionKey, 'state'],
    // Offline, the action fails and the row returns. A paused one would offer
    // its Undo much later, or be lost with the tab.
    networkMode: 'always',
    mutationFn: async ({
      action,
      targetThreadId,
      mailboxId,
      targetWorkspaceId,
    }: {
      action: ThreadAction;
      targetThreadId: string;
      mailboxId: string;
      targetWorkspaceId: string;
      threadRevisions: Record<string, MailThreadRevision>;
    }) => {
      let leaving = false;
      let heldSince: number | undefined;
      if (HOLDS.has(action)) {
        setHeldThreadId(targetThreadId);
        const { outcome, since } = await holdMailAction({
          message: t(
            action === 'trash' ? 'moved_to_trash' : 'conversation_archived'
          ),
          threadId: targetThreadId,
          undoLabel: t('undo'),
        });
        setHeldThreadId((held) => (held === targetThreadId ? null : held));
        if (outcome === 'undo') throw new MailActionUndone();
        setSyncState({ mailboxId, targetWorkspaceId }, 'syncing');
        leaving = outcome === 'leave';
        heldSince = since;
      }
      // Earlier automatic reads go first, unless the page closes meanwhile.
      if (!leaving) {
        const page = watchPageLeave();
        await Promise.race([
          waitForMailBackgroundReads(
            queryClient,
            targetWorkspaceId,
            mailboxId,
            [targetThreadId]
          ),
          page.left,
        ]).finally(page.stop);
      }
      return updateMailThreadState(
        targetWorkspaceId,
        mailboxId,
        targetThreadId,
        heldSince === undefined
          ? { action }
          : { action, heldForMs: heldForMs(heldSince) }
      );
    },
    onMutate: async (variables) => {
      const { action, targetThreadId } = variables;
      beginOperation();
      if (!HOLDS.has(action)) setSyncState(variables, 'syncing');
      const context = await snapshot(new Set([targetThreadId]), action);
      let navigatedTo: string | null | undefined;
      if (
        selectedThreadIdRef.current === targetThreadId &&
        LEAVES_FOLDER.has(action)
      ) {
        navigatedTo =
          getMailArchiveBehavior() === 'next'
            ? nextMailThreadId(
                threads,
                targetThreadId,
                new Set([targetThreadId])
              )
            : null;
        if (navigatedTo) reopenThread(navigatedTo);
        else closeThread();
      }
      return { navigatedTo, snapshot: context, settle: settleOperation };
    },
    onError: (error, variables, context) => {
      restore(context?.snapshot);
      if (error instanceof MailActionUndone) return;
      if (
        context?.snapshot?.mailboxId === activeMailboxId &&
        context.snapshot.workspaceId === workspaceId &&
        context.navigatedTo !== undefined &&
        selectedThreadIdRef.current === context.navigatedTo &&
        LEAVES_FOLDER.has(variables.action)
      ) {
        reopenThread(variables.targetThreadId);
      }
      setSyncState(variables, 'failed');
      if (
        variables.action === 'mark_read' &&
        onStaleMailbox &&
        isStaleMailboxAccessError(error)
      ) {
        onStaleMailbox();
        return;
      }
      toast.error(t('update_failed'));
    },
    onSuccess: (_data, variables) => {
      setSyncState(variables, 'synced');
    },
    onSettled: async (_data, _error, variables, context) => {
      inFlight.current.delete(variables.targetThreadId);
      // Earlier requests must not refetch and resurrect later optimistic archives.
      await (context?.settle ?? settleOperation)();
    },
  });

  const bulkMutation = useMutation({
    mutationKey: [...actionKey, 'bulk'],
    mutationFn: async ({
      action,
      threadIds,
      mailboxId,
      targetWorkspaceId,
    }: {
      action: BulkAction;
      threadIds: string[];
      mailboxId: string;
      targetWorkspaceId: string;
      threadRevisions: Record<string, MailThreadRevision>;
    }) => {
      await waitForMailBackgroundReads(
        queryClient,
        targetWorkspaceId,
        mailboxId,
        threadIds
      );
      return bulkUpdateMailThreads(targetWorkspaceId, mailboxId, {
        action,
        threadIds,
      });
    },
    onMutate: async (variables) => {
      const { action, threadIds } = variables;
      beginOperation();
      setSyncState(variables, 'syncing');
      const ids = new Set(threadIds);
      for (const id of ids) inFlight.current.add(id);
      const optimistic = await snapshot(ids, action);
      const previousThreadId = selectedThreadIdRef.current;
      let navigatedTo: string | null | undefined;
      if (
        previousThreadId &&
        ids.has(previousThreadId) &&
        (action === 'archive' || action === 'trash')
      ) {
        navigatedTo =
          getMailArchiveBehavior() === 'next'
            ? nextMailThreadId(threads, previousThreadId, ids)
            : null;
        if (navigatedTo) reopenThread(navigatedTo);
        else closeThread();
      }
      setSelectedThreads(new Set());
      return {
        ids,
        optimistic,
        previousThreadId,
        navigatedTo,
        settle: settleOperation,
      };
    },
    onError: (error, variables, context) => {
      restore(context?.optimistic);
      if (
        context?.ids &&
        context.optimistic?.mailboxId === activeMailboxId &&
        context.optimistic.workspaceId === workspaceId
      )
        setSelectedThreads(context.ids);
      if (
        context?.optimistic?.mailboxId === activeMailboxId &&
        context.optimistic.workspaceId === workspaceId &&
        context.previousThreadId &&
        context.navigatedTo !== undefined &&
        selectedThreadIdRef.current === context.navigatedTo
      ) {
        reopenThread(context.previousThreadId);
      }
      setSyncState(variables, 'failed');
      if (
        variables.action === 'mark_read' &&
        onStaleMailbox &&
        isStaleMailboxAccessError(error)
      ) {
        onStaleMailbox();
        return;
      }
      toast.error(t('update_failed'));
    },
    onSuccess: (_data, variables) => {
      setSyncState(variables, 'synced');
    },
    onSettled: async (_data, _error, variables, context) => {
      for (const id of variables.threadIds) inFlight.current.delete(id);
      await (context?.settle ?? settleOperation)();
    },
  });

  return {
    actionPending,
    actionsPending,
    bulkMutation: {
      ...bulkMutation,
      mutate: (action: BulkAction) => {
        if (!activeMailboxId) return;
        saveHeldMailAction();
        const threadIds = [...selectedThreads].filter(
          (id) => !inFlight.current.has(id)
        );
        if (!threadIds.length) return;
        for (const id of threadIds) inFlight.current.add(id);
        bulkMutation.mutate({
          action,
          threadIds,
          threadRevisions: captureRevisions(threadIds),
          mailboxId: activeMailboxId,
          targetWorkspaceId: workspaceId,
        });
      },
    },
    mutateThread: (action: ThreadAction, targetThreadId = threadId) => {
      if (!activeMailboxId) return;
      if (!targetThreadId || inFlight.current.has(targetThreadId)) return;
      if (movesNothing(action, folder)) return;
      inFlight.current.add(targetThreadId);
      stateMutation.mutate({
        action,
        targetThreadId,
        threadRevisions: captureRevisions([targetThreadId]),
        mailboxId: activeMailboxId,
        targetWorkspaceId: workspaceId,
      });
    },
    stateMutation,
    syncState: actionsPending
      ? ('syncing' as const)
      : (syncStates[operationScope] ?? 'idle'),
  };
}
