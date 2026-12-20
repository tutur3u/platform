import { hashKey, type QueryClient } from '@tanstack/react-query';
import {
  type ConnectedOnboardingProgress,
  type ConnectedOnboardingUpdate,
  getConnectedOnboardingProgress,
} from '@tuturuuu/internal-api/onboarding';
import {
  advanceOnboardingReplaySeq,
  clearOnboardingActorUncertain,
  connectedOnboardingProgressQueryKey,
  getOnboardingActorCoordination,
  isOnboardingActorUncertain,
  isWorkspaceActorActive,
  type useWorkspaceActor,
} from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { getLaunchableAppByHostname } from '@tuturuuu/utils/launchable-apps';

export type OnboardingActor = NonNullable<ReturnType<typeof useWorkspaceActor>>;
export type OnboardingData = ConnectedOnboardingProgress | null;
export const ONBOARDING_STALE_TIME_MS = 30 * 60_000;

export type QueuedOnboardingUpdate = {
  actor: OnboardingActor;
  intent: OnboardingIntent;
  queryClient: QueryClient;
  queryKey: ReturnType<typeof connectedOnboardingProgressQueryKey>;
};

export type BaselineResolution = {
  acceptedData: OnboardingData | undefined;
  acceptedQuery: ReturnType<typeof readOnboardingQuery>;
  acceptedUpdateCount: number;
  hadInterveningReplayWrite: boolean;
  ok: boolean;
};

export type DispatchOutcome =
  | { kind: 'done' }
  | { kind: 'retry'; ownRollbackCount?: number };

export function failedBaseline(
  hadInterveningReplayWrite: boolean
): BaselineResolution {
  return {
    acceptedData: undefined,
    acceptedQuery: undefined,
    acceptedUpdateCount: 0,
    hadInterveningReplayWrite,
    ok: false,
  };
}

export function applyOwnRollbackCount(
  entry: QueuedOnboardingUpdate,
  ownRollbackCount: number | undefined
): QueuedOnboardingUpdate {
  if (ownRollbackCount === undefined) return entry;
  return {
    ...entry,
    intent: {
      ...entry.intent,
      enqueueCacheUpdateCount: ownRollbackCount,
      openCacheUpdateCount: ownRollbackCount,
    },
  };
}

export function browserAppSlug() {
  return getLaunchableAppByHostname(window.location.host)?.slug ?? null;
}

export type GuideOccurrence = {
  appSlug: string;
  clearPersistedReplay: boolean;
  openCacheUpdateCount: number;
  openReplaySeq: number;
};

export type ReplayEventDetail = {
  appSlug?: string;
  persisted?: boolean;
  replaySeq?: number;
};

export interface OnboardingIntentBase {
  clearPersistedReplay: boolean;
  enqueueCacheUpdateCount: number;
  enqueueReplaySeq: number;
  openCacheUpdateCount: number;
  openReplaySeq: number;
}

export interface CloseOnboardingIntent extends OnboardingIntentBase {
  expectedReplayApp: string | null;
  kind: 'close';
}

export interface CompleteOnboardingIntent extends OnboardingIntentBase {
  expectedReplayApp: string;
  kind: 'complete';
  missionId: string;
}

export type OnboardingIntent = CloseOnboardingIntent | CompleteOnboardingIntent;

export type OnboardingFetchTracker = {
  fetchInterfered: boolean;
  fetchManualReplayWrite: boolean;
  settledManualReplayWrite: boolean;
  settledSuspect: boolean;
  trackedFetchActive: boolean;
};

const clientTrackers = new WeakMap<
  QueryClient,
  Map<string, OnboardingFetchTracker>
>();

function getOrCreateTracker(
  trackers: Map<string, OnboardingFetchTracker>,
  queryHash: string
): OnboardingFetchTracker {
  let tracker = trackers.get(queryHash);
  if (!tracker) {
    tracker = {
      fetchInterfered: false,
      fetchManualReplayWrite: false,
      settledManualReplayWrite: false,
      settledSuspect: false,
      trackedFetchActive: false,
    };
    trackers.set(queryHash, tracker);
  }
  return tracker;
}

export function ensureOnboardingFetchTracker(
  queryClient: QueryClient
): Map<string, OnboardingFetchTracker> {
  const existing = clientTrackers.get(queryClient);
  if (existing) return existing;

  const trackers = new Map<string, OnboardingFetchTracker>();
  clientTrackers.set(queryClient, trackers);

  queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryKey[0] !== 'connected-onboarding') return;
    const queryHash = event.query.queryHash;
    if (event.type === 'removed') {
      trackers.delete(queryHash);
      return;
    }
    if (event.type !== 'updated') return;

    const tracker = getOrCreateTracker(trackers, queryHash);
    if (event.action.type === 'fetch') {
      tracker.trackedFetchActive = true;
      tracker.fetchInterfered = Boolean(event.query.state.isInvalidated);
      tracker.fetchManualReplayWrite = false;
      return;
    }
    if (event.action.type === 'success') {
      if (event.action.manual) {
        if (
          tracker.trackedFetchActive ||
          event.query.state.fetchStatus !== 'idle'
        ) {
          tracker.fetchInterfered = true;
          const written = event.action.data as OnboardingData | undefined;
          if (typeof written?.replay_app === 'string') {
            tracker.fetchManualReplayWrite = true;
          }
        }
      } else {
        if (tracker.fetchInterfered || !tracker.trackedFetchActive) {
          tracker.settledSuspect = true;
          if (tracker.fetchManualReplayWrite) {
            tracker.settledManualReplayWrite = true;
          }
        } else {
          tracker.settledSuspect = false;
          tracker.settledManualReplayWrite = false;
          clearOnboardingActorUncertain(queryClient, event.query.queryKey);
        }
        tracker.trackedFetchActive = false;
        tracker.fetchInterfered = false;
        tracker.fetchManualReplayWrite = false;
      }
      return;
    }
    if (event.action.type === 'invalidate') {
      if (
        tracker.trackedFetchActive ||
        event.query.state.fetchStatus !== 'idle'
      ) {
        tracker.fetchInterfered = true;
      }
      return;
    }
    if (event.action.type === 'setState') {
      if (event.query.state.fetchStatus === 'idle') {
        if (tracker.fetchInterfered) {
          tracker.settledSuspect = true;
          if (tracker.fetchManualReplayWrite) {
            tracker.settledManualReplayWrite = true;
          }
        }
        tracker.trackedFetchActive = false;
        tracker.fetchInterfered = false;
        tracker.fetchManualReplayWrite = false;
      } else if (tracker.trackedFetchActive) {
        tracker.fetchInterfered = true;
      }
      return;
    }
    if (event.action.type === 'error') {
      if (tracker.fetchInterfered) {
        tracker.settledSuspect = true;
        if (tracker.fetchManualReplayWrite) {
          tracker.settledManualReplayWrite = true;
        }
      }
      tracker.trackedFetchActive = false;
      tracker.fetchInterfered = false;
      tracker.fetchManualReplayWrite = false;
    }
  });

  return trackers;
}

export function readOnboardingQuery(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
) {
  return queryClient.getQueryCache().find({ queryKey, exact: true });
}

export function readOnboardingState(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
) {
  return queryClient.getQueryState<OnboardingData>(queryKey);
}

export function invalidateOnboardingKey(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
) {
  void queryClient.invalidateQueries({
    queryKey,
    exact: true,
    refetchType: 'none',
  });
}

export function readOnboardingFetchTracker(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): OnboardingFetchTracker | undefined {
  return ensureOnboardingFetchTracker(queryClient).get(hashKey(queryKey));
}

export function isOnboardingBaselineStale(
  state: ReturnType<typeof readOnboardingState>,
  tracker?: OnboardingFetchTracker,
  actorUncertain = false
): boolean {
  if (!state || state.data === undefined) return true;
  if (state.isInvalidated || state.fetchStatus !== 'idle') return true;
  if (tracker?.settledSuspect) return true;
  if (actorUncertain) return true;
  if (state.dataUpdatedAt === undefined) return true;
  return Date.now() - state.dataUpdatedAt >= ONBOARDING_STALE_TIME_MS;
}

export async function readActorOnboardingProgress(
  actor: OnboardingActor,
  queryClient: QueryClient,
  queryKey: ReturnType<typeof connectedOnboardingProgressQueryKey>,
  signal?: AbortSignal
): Promise<OnboardingData> {
  actor.assertActive();
  const coord = getOnboardingActorCoordination(actor);
  const initialEpoch = coord.mutationEpoch;
  while (coord.inFlightMutations > 0 && coord.pendingSettlement) {
    await coord.pendingSettlement;
    actor.assertActive();
    if (coord.mutationEpoch !== initialEpoch) {
      const settledState = readOnboardingState(queryClient, queryKey);
      if (settledState?.data !== undefined && !settledState.isInvalidated) {
        if (!isOnboardingActorUncertain(queryClient, queryKey)) {
          return settledState.data;
        }
      }
    }
  }

  const requestEpoch = coord.mutationEpoch;
  const response = await getConnectedOnboardingProgress({ signal });
  actor.assertActive();
  if (requestEpoch !== coord.mutationEpoch || coord.inFlightMutations > 0) {
    while (coord.inFlightMutations > 0 && coord.pendingSettlement) {
      await coord.pendingSettlement;
      actor.assertActive();
    }
    if (requestEpoch !== coord.mutationEpoch) {
      const currentState = readOnboardingState(queryClient, queryKey);
      if (
        currentState?.data !== undefined &&
        !currentState.isInvalidated &&
        !isOnboardingActorUncertain(queryClient, queryKey)
      ) {
        return currentState.data;
      }
      const refreshed = await getConnectedOnboardingProgress({ signal });
      actor.assertActive();
      return refreshed;
    }
  }
  return response;
}

export function hasNewerReplayRecord(
  previousData: ConnectedOnboardingProgress | null | undefined,
  currentUpdateCount: number,
  currentReplaySeq: number,
  intent: OnboardingIntent
): boolean {
  const currentReplayApp = previousData?.replay_app ?? null;
  const hasNewerReplayEvent = currentReplaySeq > intent.openReplaySeq;
  const hasNewerCacheReplay =
    currentReplayApp !== null &&
    (currentUpdateCount > intent.enqueueCacheUpdateCount ||
      (currentUpdateCount > intent.openCacheUpdateCount &&
        currentReplayApp !== intent.expectedReplayApp));
  return hasNewerReplayEvent || hasNewerCacheReplay;
}

export function buildOnboardingPayload(
  previousData: ConnectedOnboardingProgress | null | undefined,
  currentUpdateCount: number,
  currentReplaySeq: number,
  intent: OnboardingIntent
): ConnectedOnboardingUpdate | null {
  const hasNewerReplay = hasNewerReplayRecord(
    previousData,
    currentUpdateCount,
    currentReplaySeq,
    intent
  );
  const preserveReplay = !intent.clearPersistedReplay || hasNewerReplay;

  if (intent.kind === 'close') {
    if (preserveReplay) return null;
    return { replay_app: null };
  }

  const completed = new Set(previousData?.completed_missions ?? []);
  completed.add(intent.missionId);
  if (preserveReplay) {
    return { completed_missions: [...completed] };
  }
  return {
    completed_missions: [...completed],
    replay_app: null,
  };
}

export function resolvePersistedReplayOccurrence(
  replayApp: string | null | undefined,
  actor: OnboardingActor | null | undefined,
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): GuideOccurrence | null {
  const currentSlug = browserAppSlug();
  if (!currentSlug || replayApp !== currentSlug) return null;
  const state = readOnboardingState(queryClient, queryKey);
  const openReplaySeq = actor
    ? getOnboardingActorCoordination(actor).replaySeq
    : 0;
  return {
    appSlug: currentSlug,
    clearPersistedReplay: true,
    openCacheUpdateCount: state?.dataUpdateCount ?? 0,
    openReplaySeq,
  };
}

export function resolveReplayOccurrence(
  detail: ReplayEventDetail | undefined,
  actor: OnboardingActor | null | undefined,
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): GuideOccurrence | null {
  const requested = detail?.appSlug;
  const currentSlug = browserAppSlug();
  if (!requested || requested !== currentSlug) return null;
  const clearPersistedReplay = detail?.persisted !== false;
  let openReplaySeq = 0;
  if (actor && isWorkspaceActorActive(actor)) {
    const coordination = getOnboardingActorCoordination(actor);
    if (!clearPersistedReplay) {
      openReplaySeq = coordination.replaySeq;
    } else {
      openReplaySeq =
        typeof detail?.replaySeq === 'number' &&
        detail.replaySeq >= coordination.replaySeq
          ? detail.replaySeq
          : advanceOnboardingReplaySeq(actor);
    }
  }
  const state = readOnboardingState(queryClient, queryKey);
  return {
    appSlug: requested,
    clearPersistedReplay,
    openCacheUpdateCount: state?.dataUpdateCount ?? 0,
    openReplaySeq,
  };
}

export function buildCloseIntent(
  activeOccurrence: GuideOccurrence | null,
  actor: OnboardingActor,
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): CloseOnboardingIntent {
  const state = readOnboardingState(queryClient, queryKey);
  const coordination = getOnboardingActorCoordination(actor);
  return {
    clearPersistedReplay: activeOccurrence?.clearPersistedReplay ?? true,
    enqueueCacheUpdateCount: state?.dataUpdateCount ?? 0,
    enqueueReplaySeq: coordination.replaySeq,
    expectedReplayApp: activeOccurrence?.appSlug ?? null,
    kind: 'close',
    openCacheUpdateCount: activeOccurrence?.openCacheUpdateCount ?? 0,
    openReplaySeq: activeOccurrence?.openReplaySeq ?? 0,
  };
}

export function buildCompleteIntent(
  activeOccurrence: GuideOccurrence,
  actor: OnboardingActor,
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): CompleteOnboardingIntent {
  const state = readOnboardingState(queryClient, queryKey);
  const coordination = getOnboardingActorCoordination(actor);
  return {
    clearPersistedReplay: activeOccurrence.clearPersistedReplay,
    enqueueCacheUpdateCount: state?.dataUpdateCount ?? 0,
    enqueueReplaySeq: coordination.replaySeq,
    expectedReplayApp: activeOccurrence.appSlug,
    kind: 'complete',
    missionId: `${activeOccurrence.appSlug}:complete`,
    openCacheUpdateCount: activeOccurrence.openCacheUpdateCount,
    openReplaySeq: activeOccurrence.openReplaySeq,
  };
}
