import type { AssistantScrollFollowerState } from './chatTypes';

/**
 * Matches Flutter `AssistantTranscriptScrollFollower` (`assistant_transcript_scroll_follower.dart`):
 * - Following is a statement of user intent, not just distance.
 * - Any user scroll toward older messages detaches immediately.
 * - A resting finger prevents programmatic auto-scroll while streaming.
 * - Returning within `reattachDistance` (24px) at scroll end re-attaches following.
 * - Explicit jump-to-newest or new send re-attaches following.
 */
export const ASSISTANT_SCROLL_REATTACH_DISTANCE = 24;

export function createInitialAssistantScrollFollower(): AssistantScrollFollowerState {
  return {
    following: true,
    userScrolling: false,
    pointers: 0,
    showJumpToNewest: false,
  };
}

export interface AssistantScrollMetrics {
  readonly offsetY: number;
  readonly contentHeight: number;
  readonly viewportHeight: number;
}

export function computeExtentAfter(metrics: AssistantScrollMetrics): number {
  const maxOffset = Math.max(0, metrics.contentHeight - metrics.viewportHeight);
  const safeOffset = Number.isFinite(metrics.offsetY)
    ? Math.max(0, metrics.offsetY)
    : 0;
  return Math.max(0, maxOffset - safeOffset);
}

export function handleFollowerPointerDown(
  state: AssistantScrollFollowerState
): AssistantScrollFollowerState {
  return { ...state, pointers: state.pointers + 1 };
}

export function handleFollowerPointerUp(
  state: AssistantScrollFollowerState
): AssistantScrollFollowerState {
  return { ...state, pointers: Math.max(0, state.pointers - 1) };
}

export function handleFollowerBeginDrag(
  state: AssistantScrollFollowerState
): AssistantScrollFollowerState {
  return { ...state, userScrolling: true };
}

export function handleFollowerScroll(
  state: AssistantScrollFollowerState,
  params: {
    readonly metrics: AssistantScrollMetrics;
    readonly previousOffsetY: number;
    readonly reattachDistance?: number;
  }
): AssistantScrollFollowerState {
  const reattach =
    params.reattachDistance ?? ASSISTANT_SCROLL_REATTACH_DISTANCE;
  const extentAfter = computeExtentAfter(params.metrics);
  const movedTowardOlder = params.metrics.offsetY < params.previousOffsetY;

  let following = state.following;
  if (state.userScrolling && movedTowardOlder) {
    following = false;
  }

  const showJumpToNewest = !following && extentAfter > reattach;
  if (
    following === state.following &&
    showJumpToNewest === state.showJumpToNewest
  ) {
    return state;
  }
  return {
    ...state,
    following,
    showJumpToNewest,
  };
}

export function handleFollowerScrollEnd(
  state: AssistantScrollFollowerState,
  metrics: AssistantScrollMetrics,
  reattachDistance: number = ASSISTANT_SCROLL_REATTACH_DISTANCE
): AssistantScrollFollowerState {
  const extentAfter = computeExtentAfter(metrics);
  const following =
    state.userScrolling && extentAfter <= reattachDistance
      ? true
      : state.following;
  return {
    ...state,
    following,
    userScrolling: false,
    showJumpToNewest: !following && extentAfter > reattachDistance,
  };
}

export function handleFollowerContentGrowth(
  state: AssistantScrollFollowerState,
  metrics: AssistantScrollMetrics,
  reattachDistance: number = ASSISTANT_SCROLL_REATTACH_DISTANCE
): {
  readonly state: AssistantScrollFollowerState;
  readonly shouldScrollToBottom: boolean;
} {
  const extentAfter = computeExtentAfter(metrics);
  const shouldScrollToBottom =
    state.following &&
    state.pointers === 0 &&
    !state.userScrolling &&
    extentAfter > 0;
  const nextShow = !state.following && extentAfter > reattachDistance;
  const nextState =
    nextShow === state.showJumpToNewest
      ? state
      : { ...state, showJumpToNewest: nextShow };
  return { state: nextState, shouldScrollToBottom };
}

export function handleFollowerResume(
  state: AssistantScrollFollowerState
): AssistantScrollFollowerState {
  return {
    ...state,
    following: true,
    userScrolling: false,
    showJumpToNewest: false,
  };
}

export function handleFollowerSuspend(
  state: AssistantScrollFollowerState
): AssistantScrollFollowerState {
  return {
    ...state,
    following: false,
    userScrolling: false,
  };
}
