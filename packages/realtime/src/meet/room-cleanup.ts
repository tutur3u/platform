import type { MeetRoomCommand, MeetRoomSnapshot } from './room';
import {
  MEET_MEDIA_CLEANUP_MAX_ATTEMPTS,
  startRoomBudget,
} from './room-budget';
import type { MeetRealtimeRoomTrack } from './messages';
import { publicationCleanupKey } from './room-tracks';

/** A provider success rejected by the current room still requires durable cleanup. */
export function queueUncommittedPublication(
  state: MeetRoomSnapshot,
  command: MeetRoomCommand,
  providerResult: unknown
): MeetRoomSnapshot {
  if (command.message.type !== 'sfu.tracks.publish') return state;
  const response = providerResult as {
    errorCode?: unknown;
    tracks?: Array<{ mid?: string; errorCode?: unknown }>;
  } | null;
  if (!response || response.errorCode || !Array.isArray(response.tracks))
    return state;
  const confirmedMids = new Set(
    response.tracks
      .filter((track) => track && !track.errorCode)
      .map((track) => track.mid)
  );
  const message = command.message;
  const publications = message.tracks
    .filter((track) => confirmedMids.has(track.mid))
    .map((track) => ({
      ...track,
      sessionId: message.sessionId,
      userId: command.token.userId,
    }));
  if (!publications.length) return state;
  state = startRoomBudget(state, command.token, Date.parse(command.now));
  if (!state.budget) throw new Error('publication_cleanup_budget_missing');
  return queueRoomPublicationCleanup(state, publications);
}

export function queueRoomPublicationCleanup<T extends MeetRoomSnapshot>(
  state: T,
  publications: MeetRealtimeRoomTrack[]
): T {
  if (!state.budget || !publications.length) return state;
  return {
    ...state,
    budget: {
      ...state.budget,
      cleanupAttempts: 0,
      cleanupStartedAt: undefined,
      cleanupStopped: undefined,
      cleanupStoppedAt: undefined,
      nextCleanupAt: 0,
      pendingPublications: [
        ...new Map(
          [...(state.budget.pendingPublications ?? []), ...publications].map(
            (track) => [publicationCleanupKey(track), track]
          )
        ).values(),
      ],
    },
  };
}

/** The least time between a cleanup stopping and a join or leave retrying it. */
export const MEET_MEDIA_CLEANUP_REJOIN_COOLDOWN_MS = 60_000;

/**
 * Gives an exhausted cleanup one more provider attempt, so audio left unclosed
 * cannot pause the room transcript for the rest of the meeting. A failed
 * attempt stops again, and the cooldown bounds provider calls however often
 * people reconnect.
 */
export function rearmStoppedMediaCleanup<T extends MeetRoomSnapshot>(
  state: T,
  now: number
): T {
  const budget = state.budget;
  // An ended room has no transcript left to resume.
  if (
    state.ended ||
    !budget?.cleanupStopped ||
    !budget.pendingPublications?.length
  )
    return state;
  const stoppedFor = now - (budget.cleanupStoppedAt ?? 0);
  if (stoppedFor < MEET_MEDIA_CLEANUP_REJOIN_COOLDOWN_MS) return state;
  return {
    ...state,
    budget: {
      ...budget,
      cleanupAttempts: MEET_MEDIA_CLEANUP_MAX_ATTEMPTS - 1,
      cleanupStartedAt: now,
      cleanupStopped: undefined,
      cleanupStoppedAt: undefined,
      nextCleanupAt: 0,
    },
  };
}

/** Preserve current usage counters and cleanup obligations added after a sweep started. */
export function mergePublicationCleanup(
  current: MeetRoomSnapshot,
  started: MeetRoomSnapshot,
  progress: MeetRoomSnapshot
): MeetRoomSnapshot {
  if (!current.budget) return current;
  const startedKeys = new Set(
    (started.budget?.pendingPublications ?? []).map(publicationCleanupKey)
  );
  const remaining = new Set(
    (progress.budget?.pendingPublications ?? []).map(publicationCleanupKey)
  );
  const completed = new Set(
    [...startedKeys].filter((key) => !remaining.has(key))
  );
  const nextPending = current.budget.pendingPublications?.filter(
    (track) => !completed.has(publicationCleanupKey(track))
  );
  if (!nextPending?.length) {
    return {
      ...current,
      budget: {
        ...current.budget,
        pendingPublications: nextPending,
        cleanupAttempts: 0,
        cleanupStartedAt: undefined,
        cleanupStopped: undefined,
        cleanupStoppedAt: undefined,
        nextCleanupAt: undefined,
      },
    };
  }
  const hasNewOnly = nextPending.every(
    (track) => !startedKeys.has(publicationCleanupKey(track))
  );
  return {
    ...current,
    budget: {
      ...current.budget,
      pendingPublications: nextPending,
      ...(hasNewOnly
        ? {
            cleanupAttempts: 0,
            cleanupStartedAt: undefined,
            cleanupStopped: undefined,
            cleanupStoppedAt: undefined,
            nextCleanupAt: 0,
          }
        : {}),
    },
  };
}
