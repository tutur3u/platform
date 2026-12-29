import type { ChatThreadScrollState } from './threadTypes';

/** Offset (in px) from the newest edge of an inverted FlatList treated as "at newest". */
export const CHAT_AT_NEWEST_THRESHOLD = 48;
const MAX_TRACKED_SEEN_IDS = 400;

export function createInitialThreadScrollState(
  newestMessageId: string | null = null,
  oldestMessageId: string | null = null
): ChatThreadScrollState {
  const seen: string[] = [];
  if (newestMessageId) seen.push(newestMessageId);
  if (oldestMessageId && oldestMessageId !== newestMessageId) {
    seen.push(oldestMessageId);
  }
  return {
    isAtNewest: true,
    pendingNewCount: 0,
    lastSeenNewestId: newestMessageId,
    oldestMessageId,
    seenMessageIds: seen,
    streamingPendingCounted: false,
  };
}

function mergeSeenMessageIds(
  prev: readonly string[] | undefined,
  current: readonly string[]
): readonly string[] {
  const set = new Set<string>(current);
  if (prev) {
    for (const id of prev) {
      if (set.size >= MAX_TRACKED_SEEN_IDS) break;
      set.add(id);
    }
  }
  return Array.from(set).slice(0, MAX_TRACKED_SEEN_IDS);
}

/**
 * Updates scroll state when the user scrolls the inverted list (`offsetY === 0` is newest).
 */
export function applyScrollOffset(
  state: ChatThreadScrollState,
  offsetY: number,
  threshold: number = CHAT_AT_NEWEST_THRESHOLD
): ChatThreadScrollState {
  const safeOffset = Number.isFinite(offsetY) ? Math.max(0, offsetY) : 0;
  const isAtNewest = safeOffset <= threshold;
  if (isAtNewest) {
    if (
      state.isAtNewest &&
      state.pendingNewCount === 0 &&
      !state.streamingPendingCounted
    ) {
      return state;
    }
    return {
      ...state,
      isAtNewest: true,
      pendingNewCount: 0,
      streamingPendingCounted: false,
    };
  }
  if (!state.isAtNewest) return state;
  return {
    ...state,
    isAtNewest: false,
  };
}

export interface ThreadListUpdateTransition {
  readonly state: ChatThreadScrollState;
  readonly shouldJumpToNewest: boolean;
}

/**
 * Reconciles message list changes (new arrivals, streaming replies, deletions/blocks,
 * transient empty reloads, and older history pages):
 * - During a transient empty reload (`messageIdsNewestFirst` empty), keeps the current
 *   reading position and pending count so scrolled-up readers do not lose their place.
 * - When older messages load (newest id unchanged), keeps scroll position and never jumps.
 * - When the newest head disappears (deleted or sender blocked) and the new head was
 *   already seen, does not count it as "+1 new message".
 * - When a streamed assistant reply completes and becomes a saved message, counts it once.
 * - When genuinely newer messages arrive:
 *   - jumps to newest ONLY if the user is already at the newest position;
 *   - otherwise preserves scroll position and increments `pendingNewCount`.
 */
export function reconcileThreadListUpdate(
  state: ChatThreadScrollState,
  params: {
    /** Real message ids ordered newest-first (index 0 is newest). */
    readonly messageIdsNewestFirst: readonly string[];
    /** True while an assistant reply is actively streaming. */
    readonly streamingActive?: boolean;
  }
): ThreadListUpdateTransition {
  const ids = params.messageIdsNewestFirst;
  const streamingActive = Boolean(params.streamingActive);
  const newestId = ids[0] ?? null;
  const oldestId = ids[ids.length - 1] ?? null;

  // Transient empty reload: preserve scroll position, pending count, and seen ids.
  if (newestId === null) {
    if (streamingActive && state.isAtNewest) {
      return { state, shouldJumpToNewest: true };
    }
    return { state, shouldJumpToNewest: false };
  }

  const seenSet = new Set(state.seenMessageIds ?? []);
  if (state.lastSeenNewestId) seenSet.add(state.lastSeenNewestId);
  if (state.oldestMessageId) seenSet.add(state.oldestMessageId);
  const mergedSeenIds = mergeSeenMessageIds(state.seenMessageIds, ids);

  // First populated load for this conversation: stay at newest without extra jump.
  if (state.lastSeenNewestId === null) {
    return {
      state: {
        isAtNewest: true,
        pendingNewCount: 0,
        lastSeenNewestId: newestId,
        oldestMessageId: oldestId,
        seenMessageIds: mergedSeenIds,
        streamingPendingCounted: false,
      },
      shouldJumpToNewest: false,
    };
  }

  // Head message unchanged (e.g. older page loaded or mid-thread edits).
  if (newestId === state.lastSeenNewestId) {
    if (streamingActive) {
      if (state.isAtNewest) {
        return {
          state: {
            ...state,
            oldestMessageId: oldestId,
            seenMessageIds: mergedSeenIds,
            streamingPendingCounted: false,
          },
          shouldJumpToNewest: true,
        };
      }
      if (!state.streamingPendingCounted) {
        return {
          state: {
            ...state,
            oldestMessageId: oldestId,
            seenMessageIds: mergedSeenIds,
            pendingNewCount: state.pendingNewCount + 1,
            streamingPendingCounted: true,
          },
          shouldJumpToNewest: false,
        };
      }
    } else if (state.streamingPendingCounted) {
      // Streaming cancelled without a persisted message arriving.
      return {
        state: {
          ...state,
          oldestMessageId: oldestId,
          seenMessageIds: mergedSeenIds,
          pendingNewCount: Math.max(0, state.pendingNewCount - 1),
          streamingPendingCounted: false,
        },
        shouldJumpToNewest: false,
      };
    }

    return {
      state: {
        ...state,
        oldestMessageId: oldestId,
        seenMessageIds: mergedSeenIds,
      },
      shouldJumpToNewest: false,
    };
  }

  const previousHeadIndex = ids.indexOf(state.lastSeenNewestId);
  let addedAtNewest = 0;
  if (previousHeadIndex > 0) {
    for (let i = 0; i < previousHeadIndex; i += 1) {
      const candidate = ids[i];
      if (candidate && !seenSet.has(candidate)) {
        addedAtNewest += 1;
      }
    }
  } else if (previousHeadIndex === -1) {
    // Old head disappeared (deleted, blocked, or replaced). Only count unseen messages.
    if (!seenSet.has(newestId)) {
      let unseenPrefix = 0;
      for (const candidate of ids) {
        if (seenSet.has(candidate)) break;
        unseenPrefix += 1;
      }
      addedAtNewest = Math.max(1, unseenPrefix);
    }
  }

  if (state.isAtNewest) {
    return {
      state: {
        isAtNewest: true,
        pendingNewCount: 0,
        lastSeenNewestId: newestId,
        oldestMessageId: oldestId,
        seenMessageIds: mergedSeenIds,
        streamingPendingCounted: false,
      },
      shouldJumpToNewest: addedAtNewest > 0 || streamingActive,
    };
  }

  // If a streaming reply was already counted and the saved message just landed, avoid double-counting.
  let nextPending = state.pendingNewCount;
  let nextStreamingCounted = Boolean(state.streamingPendingCounted);

  if (addedAtNewest > 0) {
    const netAdded = nextStreamingCounted
      ? Math.max(0, addedAtNewest - 1)
      : addedAtNewest;
    nextPending += netAdded;
    nextStreamingCounted = false;
  }

  if (streamingActive && !nextStreamingCounted) {
    nextPending += 1;
    nextStreamingCounted = true;
  } else if (!streamingActive && nextStreamingCounted && addedAtNewest === 0) {
    nextPending = Math.max(0, nextPending - 1);
    nextStreamingCounted = false;
  }

  return {
    state: {
      isAtNewest: false,
      pendingNewCount: nextPending,
      lastSeenNewestId: newestId,
      oldestMessageId: oldestId,
      seenMessageIds: mergedSeenIds,
      streamingPendingCounted: nextStreamingCounted,
    },
    shouldJumpToNewest: false,
  };
}

/**
 * Handles an explicit tap on the "Jump to newest" button.
 */
export function applyJumpToNewestTap(
  state: ChatThreadScrollState,
  newestMessageId: string | null
): ThreadListUpdateTransition {
  return {
    state: {
      ...state,
      isAtNewest: true,
      pendingNewCount: 0,
      lastSeenNewestId: newestMessageId ?? state.lastSeenNewestId,
      streamingPendingCounted: false,
    },
    shouldJumpToNewest: true,
  };
}
