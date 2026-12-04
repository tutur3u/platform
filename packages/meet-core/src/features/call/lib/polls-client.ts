'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  encodePathSegment,
  getInternalApiClient,
  resolveOwnAppApiPath,
} from '@tuturuuu/internal-api/client';
import type { MeetRealtimeServerMessage } from '@tuturuuu/realtime/meet';
import type {
  PollsView,
  ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';
import { useEffect } from 'react';
import type { PollAction } from '../server/polls';

const pollsPath = (meetingId: string) =>
  `/api/meet-call/${encodePathSegment(meetingId)}/polls`;

export function pollExportUrl(
  meetingId: string,
  pollId: string,
  format: 'csv' | 'json'
) {
  return resolveOwnAppApiPath(
    'meet',
    `${pollsPath(meetingId)}?${new URLSearchParams({ pollId, format })}`
  );
}

/** Reads the room's polls from the server; rejects when it cannot answer. */
export function fetchPolls(meetingId: string, signal?: AbortSignal) {
  return getInternalApiClient().json<PollsView>(pollsPath(meetingId), {
    signal,
  });
}

export type PollActionResult = {
  pollId?: string;
  /** For an analysis: false when the stored one already covered every answer. */
  analyzed?: boolean;
  fallback?: boolean;
  summary?: string | null;
  responseCount?: number;
};

export function sendPollAction(meetingId: string, action: PollAction) {
  return getInternalApiClient().json<PollActionResult>(pollsPath(meetingId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
  });
}

export const pollsKey = (meetingId: string, accountId: string) =>
  ['meet-call-polls', meetingId, accountId] as const;

function openPollChannel(meetingId: string) {
  return typeof BroadcastChannel === 'undefined'
    ? undefined
    : new BroadcastChannel(`meet-call-polls:${meetingId}`);
}

export function notifyPollMutation(meetingId: string) {
  const channel = openPollChannel(meetingId);
  channel?.postMessage('changed');
  channel?.close();
}

export type PollChangedMessage = Extract<
  MeetRealtimeServerMessage,
  { type: 'polls.changed' }
>;

/**
 * A participant's copy of a poll that is not closed: no model answer and no
 * quiz key, as the room projects it.
 */
function withoutAnswerKey(poll: ProjectedPoll): ProjectedPoll {
  const model = 'modelAnswer' in poll && poll.modelAnswer !== undefined;
  const meta = poll.quizMeta;
  const key =
    !!meta &&
    (meta.explanation !== undefined || meta.correctOptionIds !== undefined);
  if (!model && !key) return poll;
  return {
    ...poll,
    ...(model ? { modelAnswer: undefined } : {}),
    ...(key
      ? { quizMeta: { timeLimitSec: meta.timeLimitSec, points: meta.points } }
      : {}),
  } as ProjectedPoll;
}

/**
 * Applies a realtime poll change to a view without a read. Hiding results,
 * reopening a poll or unsharing the analysis drops what participants lose:
 * results, the report, the model answer and the quiz key.
 */
export function applyPollPatch(
  current: PollsView | undefined,
  event: PollChangedMessage
): PollsView | undefined {
  if (!current) return current;
  if (event.deleted) {
    const next = current.polls.filter((poll) => poll.id !== event.pollId);
    return next.length === current.polls.length
      ? current
      : { ...current, polls: next };
  }
  let changed = false;
  const participant = !current.canManage;
  const polls = current.polls.map((poll) => {
    if (poll.id !== event.pollId) return poll;
    // A launched draft's text, options and settings come from the next read,
    // so the cached draft stays a draft until then.
    if (poll.status === 'draft') return poll;
    const status = event.status ?? poll.status;
    const resultsVisible = event.resultsVisible ?? poll.resultsVisible;
    const hidden = status !== 'closed' && !resultsVisible;
    let next: ProjectedPoll = poll;
    if (status !== poll.status || resultsVisible !== poll.resultsVisible)
      next = { ...next, status, resultsVisible };
    // The archive time itself comes from the next read.
    if (event.archived === true && next.archivedAt === undefined)
      next = { ...next, archivedAt: Date.now() };
    if (event.archived === false && next.archivedAt !== undefined) {
      const { archivedAt: _archivedAt, ...restored } = next;
      next = restored as ProjectedPoll;
    }
    if (participant && hidden && next.results !== null)
      next = { ...next, results: null };
    // The report participants get, withdrawn until the next read says
    // otherwise.
    const report = participant ? 'analysis' : 'roomAnalysis';
    if ((hidden || event.analysisWithdrawn) && next[report] !== undefined)
      next = participant
        ? { ...next, analysis: undefined }
        : { ...next, roomAnalysis: undefined };
    if (participant && status !== 'closed') next = withoutAnswerKey(next);
    if (next === poll) return poll;
    changed = true;
    return next;
  });
  return changed ? { ...current, polls } : current;
}

/** Whether a change withdraws something participants could see. */
const withdraws = (event: PollChangedMessage) =>
  !!event.deleted ||
  event.resultsVisible === false ||
  event.status === 'active' ||
  !!event.analysisWithdrawn;

/** A change without the parts that would show more than a read did. */
function hidingHalf(event: PollChangedMessage): PollChangedMessage {
  const { resultsVisible, status, ...rest } = event;
  return {
    ...rest,
    ...(resultsVisible === false ? { resultsVisible } : {}),
    ...(status === 'active' ? { status } : {}),
  };
}

/** Whether a change moves a poll's status, visibility or report. */
const moves = (event: PollChangedMessage) =>
  withdraws(event) ||
  event.status !== undefined ||
  event.resultsVisible !== undefined;

/** Changes kept per meeting for reads still in flight. */
const FENCE_LIMIT = 64;

/**
 * Status, visibility and report changes per meeting, numbered in arrival
 * order. A read that started before a withdrawing change may still carry
 * what it withdrew, so the hiding half of every later change is applied
 * again over it, in order. A later reveal is not replayed: showing results
 * or closing a poll waits for the re-read that follows a fenced read.
 */
const pollFences = new Map<
  string,
  { seq: number; event: PollChangedMessage }[]
>();
// One counter for every meeting, so dropping a meeting's changes when its
// last panel closes never rewinds the number a read in flight compares to.
let fenceSeq = 0;

export function recordPollFence(meetingId: string, event: PollChangedMessage) {
  if (!moves(event)) return;
  fenceSeq += 1;
  const events = pollFences.get(meetingId) ?? [];
  events.push({ seq: fenceSeq, event });
  if (events.length > FENCE_LIMIT) events.shift();
  pollFences.set(meetingId, events);
}

export const pollFenceSeq = () => fenceSeq;

/**
 * A read that started at `startedSeq`, with the changes since applied when
 * any of them withdraws something. The result is the read itself when
 * nothing was applied; otherwise the caller reads again, since a patch only
 * ever hides.
 */
export function fencePollRead(
  meetingId: string,
  startedSeq: number,
  read: PollsView
): PollsView {
  const later = (pollFences.get(meetingId) ?? []).filter(
    ({ seq }) => seq > startedSeq
  );
  if (!later.some(({ event }) => withdraws(event))) return read;
  return later.reduce(
    (view, { event }) => applyPollPatch(view, hidingHalf(event)) ?? view,
    read
  );
}

type PollSubscriber = {
  accountId: string;
  client: ReturnType<typeof useQueryClient>;
  patch: (event: PollChangedMessage) => void;
};
const pollListeners = new Map<string, Set<PollSubscriber>>();
const pollRefetchTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** While the panel is open or a poll runs, signed-in views stay current. */
export const POLLS_LIVE_REFRESH_MS = 3000;
/**
 * Otherwise a new poll shows within this delay; a poll started in this
 * browser shows at once through the poll channel.
 */
export const POLLS_IDLE_REFRESH_MS = 15_000;
/** Guests rely on `polls.changed` WebSocket events with a 15 s fallback. */
export const POLLS_GUEST_REFRESH_MS = 15_000;
/** Spread WS-triggered poll refetches over 0–750 ms to avoid synchronized bursts. */
export const POLLS_WS_REFETCH_JITTER_MS = 750;

export function pollsRefreshInterval(
  open: boolean,
  hasActivePoll: boolean,
  guest = false
) {
  if (guest) return POLLS_GUEST_REFRESH_MS;
  return open || hasActivePoll ? POLLS_LIVE_REFRESH_MS : POLLS_IDLE_REFRESH_MS;
}

function forEachUniqueTarget(
  listeners: ReadonlySet<PollSubscriber>,
  run: (subscriber: PollSubscriber) => void
) {
  const seen = new Map<ReturnType<typeof useQueryClient>, Set<string>>();
  for (const subscriber of listeners) {
    let accounts = seen.get(subscriber.client);
    if (!accounts) {
      accounts = new Set();
      seen.set(subscriber.client, accounts);
    }
    if (accounts.has(subscriber.accountId)) continue;
    accounts.add(subscriber.accountId);
    run(subscriber);
  }
}

export function handleRoomPollsMessage(
  meetingId: string,
  message: MeetRealtimeServerMessage
) {
  if (message.type !== 'polls.changed') return;
  const listeners = pollListeners.get(meetingId);
  // A read through the polls query runs only while its panel is subscribed:
  // the query is enabled, and the panels that refetch it are shown, only
  // while polls are live, and unsubscribing cancels a read in flight. A
  // change with no subscriber therefore has no query read to fence.
  if (!listeners || listeners.size === 0) return;
  recordPollFence(meetingId, message);
  forEachUniqueTarget(listeners, (subscriber) => subscriber.patch(message));
  if (pollRefetchTimers.has(meetingId)) return;
  const delayMs = Math.floor(Math.random() * (POLLS_WS_REFETCH_JITTER_MS + 1));
  const timer = setTimeout(() => {
    pollRefetchTimers.delete(meetingId);
    const current = pollListeners.get(meetingId);
    if (!current) return;
    forEachUniqueTarget(current, ({ client, accountId }) => {
      void client.invalidateQueries({
        queryKey: pollsKey(meetingId, accountId),
      });
    });
  }, delayMs);
  pollRefetchTimers.set(meetingId, timer);
}

export function useCallPolls(
  meetingId: string,
  accountId: string,
  enabled: boolean,
  open: boolean,
  guest = false
) {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const key = pollsKey(meetingId, accountId);
    const subscriber: PollSubscriber = {
      accountId,
      client,
      patch: (event) => {
        client.setQueryData<PollsView>(key, (current) =>
          applyPollPatch(current, event)
        );
      },
    };
    let listeners = pollListeners.get(meetingId);
    if (!listeners) {
      listeners = new Set();
      pollListeners.set(meetingId, listeners);
    }
    listeners.add(subscriber);
    const channel = openPollChannel(meetingId);
    if (channel) {
      channel.onmessage = () => {
        void client.invalidateQueries({ queryKey: key });
      };
    }
    return () => {
      listeners.delete(subscriber);
      // Without a subscriber no later change is fenced, so a read still in
      // flight could bring back what such a change withdrew.
      const held = [...listeners].some(
        (other) => other.client === client && other.accountId === accountId
      );
      if (!held) void client.cancelQueries({ queryKey: key });
      if (listeners.size === 0) {
        pollListeners.delete(meetingId);
        pollFences.delete(meetingId);
        const pending = pollRefetchTimers.get(meetingId);
        if (pending !== undefined) {
          clearTimeout(pending);
          pollRefetchTimers.delete(meetingId);
        }
      }
      channel?.close();
    };
  }, [accountId, client, enabled, meetingId]);

  return useQuery<PollsView>({
    queryKey: pollsKey(meetingId, accountId),
    queryFn: async ({ signal }) => {
      const started = pollFenceSeq();
      const read = await fetchPolls(meetingId, signal);
      const fenced = fencePollRead(meetingId, started, read);
      // A patched read may hide more than the room does now; read again.
      if (fenced !== read)
        setTimeout(() => {
          void client.invalidateQueries({
            queryKey: pollsKey(meetingId, accountId),
          });
        }, 0);
      return fenced;
    },
    enabled,
    refetchInterval: (query) =>
      pollsRefreshInterval(
        open,
        Boolean(
          query.state.data?.polls.some(
            (poll: ProjectedPoll) => poll.status === 'active'
          )
        ),
        guest
      ),
    retry: false,
  });
}
