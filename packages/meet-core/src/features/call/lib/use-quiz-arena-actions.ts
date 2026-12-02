'use client';

import {
  type MutationObserverResult,
  type MutationOptions,
  type QueryClient,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import type {
  QuizArenaAction,
  QuizArenaActionResult,
} from '../server/quiz-arena';
import {
  notifyQuizArenaMutation,
  type QuizArenaClientView,
  quizArenaKey,
  sendQuizArenaAction,
} from './quiz-arena-client';
import type { PendingArenaAction } from './quiz-arena-optimistic';

/** An action the room accepted at `seq`, drawn until a view reaches it. */
export type AcceptedArenaAction = PendingArenaAction & { seq: number };

type Handlers = {
  onStart?: (action: QuizArenaAction) => void;
  /** Return `true` when the result was handled and no refresh is needed. */
  onResult?: (
    result: QuizArenaActionResult,
    action: QuizArenaAction
  ) => boolean;
  /** The latest drawn action the room accepted. */
  onAccepted?: (accepted: AcceptedArenaAction) => void;
};

const DRAWN = new Set<QuizArenaAction['action']>(['pickTile', 'answer']);

/**
 * Quiz Arena action options. The cache is never written optimistically: it
 * holds only views the room returned, which is what participants and the
 * host's participant preview see. The acting view draws the pending action
 * from the mutation itself, and the last accepted one until a read reaches the
 * room's acknowledged sequence (`drawnArenaActions`), so neither a slow read,
 * a failed read nor a later refused action takes it off the screen. A success
 * stays pending until the read back finishes, so a second click cannot act on
 * a replaced view.
 */
export function quizArenaMutationOptions(
  queryClient: QueryClient,
  meetingId: string,
  accountId: string,
  { onStart, onResult, onAccepted }: Handlers = {},
  send: (action: QuizArenaAction) => Promise<QuizArenaActionResult> = (
    action
  ) => sendQuizArenaAction(meetingId, action)
): MutationOptions<
  QuizArenaActionResult,
  Error,
  QuizArenaAction,
  { submittedAt: number }
> {
  const key = quizArenaKey(meetingId, accountId);
  return {
    mutationFn: send,
    onMutate: (action) => {
      onStart?.(action);
      return { submittedAt: Date.now() };
    },
    onError: () => {
      // A refusal usually means this view is behind the room (the tile
      // closed, the turn moved on), so read the room again.
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onSuccess: (result, action, context) => {
      if (onResult?.(result, action)) return;
      if (DRAWN.has(action.action) && typeof result.seq === 'number')
        onAccepted?.({
          action,
          submittedAt: context?.submittedAt ?? Date.now(),
          seq: result.seq,
        });
      notifyQuizArenaMutation(meetingId);
      return queryClient.invalidateQueries({ queryKey: key });
    },
  };
}

/**
 * The actions to draw on the acting view, oldest first: the last accepted one
 * while the cached view is behind it, then the one still waiting for the room.
 */
export function drawnArenaActions(
  mutation: Pick<
    MutationObserverResult<QuizArenaActionResult, Error, QuizArenaAction>,
    'isPending' | 'variables' | 'submittedAt'
  >,
  accepted: AcceptedArenaAction | undefined,
  view: QuizArenaClientView | undefined
): PendingArenaAction[] {
  const drawn: PendingArenaAction[] = [];
  if (accepted && view?.kind === 'full' && view.seq < accepted.seq)
    drawn.push(accepted);
  if (mutation.isPending && mutation.variables)
    drawn.push({
      action: mutation.variables,
      submittedAt: mutation.submittedAt,
    });
  return drawn;
}

/** Sends Quiz Arena actions; see `quizArenaMutationOptions`. */
export function useQuizArenaActions(
  meetingId: string,
  accountId: string,
  handlers: Omit<Handlers, 'onAccepted'> = {}
) {
  const queryClient = useQueryClient();
  const [accepted, setAccepted] = useState<AcceptedArenaAction>();
  const mutation = useMutation(
    quizArenaMutationOptions(queryClient, meetingId, accountId, {
      ...handlers,
      onAccepted: setAccepted,
    })
  );
  return { mutation, accepted };
}
