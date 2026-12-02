'use client';

import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import type { PollsView } from '@tuturuuu/realtime/meet/room-polls';
import { useCallback, useLayoutEffect, useRef } from 'react';
import {
  fencePollRead,
  fetchPolls,
  notifyPollMutation,
  pollFenceSeq,
  pollsKey,
  sendPollAction,
} from '../../lib/polls-client';
import {
  useActivityStop,
  useActivityStopPending,
} from '../../stage-layout/activity-stop';

/** The mutation key of every poll action the panel sends. */
export const pollActionKey = (meetingId: string) =>
  ['meet-poll-action', meetingId] as const;

/** A poll action refused because Polls is stopping and closing. */
export class PollsClosingError extends Error {
  constructor() {
    super('Polls is closing');
  }
}

// Kept per meeting, not per panel, so a panel that remounts while a launch
// is under way still waits for it and still refuses new actions.
const inflight = new Map<string, Set<Promise<unknown>>>();
const stopping = new Set<string>();

async function settleInflight(meetingId: string) {
  for (let set = inflight.get(meetingId); set?.size;) {
    await Promise.allSettled([...set]);
    set = inflight.get(meetingId);
  }
}

const running = (view: PollsView | undefined) =>
  view?.polls.filter((poll) => poll.status === 'active') ?? [];

/**
 * "Stop and close for everyone" for Polls, offered while `offered` is true or
 * a poll action of the meeting (keyed by `pollActionKey`) is under way, such
 * as a launch the host started just before closing.
 *
 * The stop first lets the meeting's poll actions in flight finish, and new
 * ones are refused until the close that follows settles, so a poll launched
 * around the close cannot outlive it. It then closes every poll the server
 * reports running and settles only once every close has answered and a
 * second server read shows none running. An update the client sees while
 * that read is out that shows a poll running (a co-host reopened one) also
 * keeps the activity open, as does a server that cannot be reached.
 *
 * Returns `track`, which every poll action of the panel runs through, and
 * `closing`, true while a stop-and-close for Polls is under way.
 */
export function usePollsStop({
  meetingId,
  accountId,
  canManage,
  offered,
}: {
  meetingId: string;
  accountId: string;
  /** Undefined until the polls list has loaded. */
  canManage: boolean | undefined;
  offered: boolean;
}) {
  const queryClient = useQueryClient();
  const acting = useIsMutating({ mutationKey: pollActionKey(meetingId) }) > 0;
  const closing = useActivityStopPending();
  const closingRef = useRef(closing);
  const offeredRef = useRef(offered);
  const knownRef = useRef(canManage !== undefined);
  useLayoutEffect(() => {
    closingRef.current = closing;
    offeredRef.current = offered;
    knownRef.current = canManage !== undefined;
  });

  // Registered for managers even while nothing runs, so a close by someone
  // alone in the call right after starting a launch still waits for it, and
  // while the list has not loaded, when a poll may be running unseen.
  useActivityStop(
    canManage === true && (offered || acting),
    async () => {
      // The mutation cache is read directly: a launch clicked a moment ago
      // is pending there before any render or request reflects it.
      if (
        knownRef.current &&
        !offeredRef.current &&
        !inflight.get(meetingId)?.size &&
        !queryClient.isMutating({ mutationKey: pollActionKey(meetingId) })
      )
        return;
      await stopPolls();
    },
    { standby: canManage !== false }
  );

  async function stopPolls() {
    stopping.add(meetingId);
    try {
      await settleInflight(meetingId);
      const current = await fetchPolls(meetingId);
      // Only managers can end polls; nothing here is this person's to stop.
      if (!current.canManage) return;
      const open = running(current);
      const closed = await Promise.allSettled(
        open.map((poll) =>
          sendPollAction(meetingId, { action: 'close', pollId: poll.id })
        )
      );
      if (open.length) notifyPollMutation(meetingId);
      const key = pollsKey(meetingId, accountId);
      // Refreshes sent before the closes are dropped. From here on, any
      // update that shows a poll running fails the stop, even when a later
      // one overwrites it.
      await queryClient.cancelQueries({ queryKey: key });
      const cache = queryClient.getQueryCache();
      const target = cache.find<PollsView>({ queryKey: key, exact: true });
      let reopened = false;
      // Only updates that deliver poll data count: a refetch starting or
      // pausing re-emits the view held from before the closes.
      const unwatch = cache.subscribe((event) => {
        if (
          event.type === 'updated' &&
          event.query === target &&
          (event.action.type === 'success' ||
            event.action.type === 'setState') &&
          running(target.state.data).length
        )
          reopened = true;
      });
      let fresh: PollsView;
      const started = pollFenceSeq();
      try {
        // A direct read: a query refetch paused offline would settle with
        // the cached view, which realtime updates may already show closed.
        fresh = await fetchPolls(meetingId);
      } finally {
        unwatch();
      }
      if (reopened) throw new Error('A poll is running again');
      // The cache gets the read as the query would show it: anything a
      // change during the read withdrew stays hidden. Whether a poll still
      // runs is decided on the read itself.
      queryClient.setQueryData(key, fencePollRead(meetingId, started, fresh));
      if (closed.some((result) => result.status === 'rejected'))
        throw new Error('A poll did not close');
      if (running(fresh).length) throw new Error('A poll is still running');
    } finally {
      stopping.delete(meetingId);
    }
  }

  const track = useCallback(
    <T>(work: () => Promise<T>): Promise<T> => {
      if (stopping.has(meetingId) || closingRef.current)
        return Promise.reject(new PollsClosingError());
      const promise = work();
      let set = inflight.get(meetingId);
      if (!set) inflight.set(meetingId, (set = new Set()));
      const own = set;
      own.add(promise);
      promise
        .finally(() => {
          own.delete(promise);
          if (!own.size && inflight.get(meetingId) === own)
            inflight.delete(meetingId);
        })
        .catch(() => {});
      return promise;
    },
    [meetingId]
  );
  return { track, closing };
}
