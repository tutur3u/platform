'use client';

import {
  hashKey,
  isCancelledError,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type ConnectedOnboardingProgress,
  updateConnectedOnboardingProgress,
} from '@tuturuuu/internal-api/onboarding';
import { useAfterFirstPaint } from '@tuturuuu/ui/hooks/use-after-first-paint';
import {
  connectedOnboardingProgressQueryKey,
  enqueueActorOnboardingTask,
  getOnboardingActorCoordination,
  isOnboardingActorUncertain,
  isWorkspaceActorActive,
  markOnboardingActorUncertain,
  useWorkspaceActor,
  watchOnboardingPatchInterference,
} from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { getLaunchableApp } from '@tuturuuu/utils/launchable-apps';
import { getOnboardingMission } from '@tuturuuu/utils/onboarding';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppGuideDialog } from './app-guide-dialog';
import {
  applyOwnRollbackCount,
  type BaselineResolution,
  buildCloseIntent,
  buildCompleteIntent,
  buildOnboardingPayload,
  type DispatchOutcome,
  ensureOnboardingFetchTracker,
  failedBaseline,
  type GuideOccurrence,
  hasNewerReplayRecord,
  invalidateOnboardingKey,
  isOnboardingBaselineStale,
  ONBOARDING_STALE_TIME_MS,
  type OnboardingData,
  type QueuedOnboardingUpdate,
  readActorOnboardingProgress,
  readOnboardingFetchTracker,
  readOnboardingQuery,
  readOnboardingState,
  type ReplayEventDetail,
  resolvePersistedReplayOccurrence,
  resolveReplayOccurrence,
} from './app-guide-fetch-tracker';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function connectedOnboardingQueryKey(actorId?: string | null) {
  return connectedOnboardingProgressQueryKey(actorId);
}

async function resolveAuthoritativeBaseline(
  item: QueuedOnboardingUpdate,
  requireFresh = false
): Promise<BaselineResolution> {
  const hasAcceptableBaseline = (
    state: ReturnType<typeof readOnboardingState>
  ) => {
    if (requireFresh) {
      return !isOnboardingBaselineStale(
        state,
        readOnboardingFetchTracker(item.queryClient, item.queryKey),
        isOnboardingActorUncertain(item.queryClient, item.queryKey)
      );
    }
    return state?.data !== undefined;
  };

  const targetQueryHash = hashKey(item.queryKey);
  let hadInterveningReplayWrite = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (!isWorkspaceActorActive(item.actor)) {
      return failedBaseline(hadInterveningReplayWrite);
    }
    const preAttemptState = readOnboardingState(
      item.queryClient,
      item.queryKey
    );
    const preAttemptFetching = Boolean(
      preAttemptState && preAttemptState.fetchStatus !== 'idle'
    );
    const startedInvalidated = Boolean(preAttemptState?.isInvalidated);
    const tracker = readOnboardingFetchTracker(item.queryClient, item.queryKey);
    const preJoinInterfered =
      preAttemptFetching &&
      (!tracker?.trackedFetchActive ||
        tracker.fetchInterfered ||
        startedInvalidated);
    if (preAttemptFetching && tracker?.fetchManualReplayWrite) {
      hadInterveningReplayWrite = true;
    }
    if (!preAttemptFetching && startedInvalidated) {
      const query = readOnboardingQuery(item.queryClient, item.queryKey);
      query?.setState({ isInvalidated: false });
    }
    let observedRealFetchCommit = false;
    let observedManualWrite = false;
    let observedInvalidation = false;
    let observedNonFetchMutation = false;
    const unsubscribe = item.queryClient.getQueryCache().subscribe((event) => {
      if (event.query.queryHash !== targetQueryHash) return;
      if (event.type === 'removed') {
        observedNonFetchMutation = true;
        return;
      }
      if (event.type !== 'updated') return;
      if (event.action.type === 'success') {
        if (event.action.manual) {
          observedManualWrite = true;
          const written = event.action.data as OnboardingData | undefined;
          if (typeof written?.replay_app === 'string') {
            hadInterveningReplayWrite = true;
          }
        } else {
          observedRealFetchCommit = true;
        }
        return;
      }
      if (event.action.type === 'invalidate') {
        observedInvalidation = true;
        return;
      }
      if (event.action.type === 'setState') {
        observedNonFetchMutation = true;
      }
    });
    try {
      await item.queryClient.fetchQuery({
        queryKey: item.queryKey,
        staleTime: requireFresh ? 0 : undefined,
        queryFn: () =>
          readActorOnboardingProgress(
            item.actor,
            item.queryClient,
            item.queryKey
          ),
      });
      if (!isWorkspaceActorActive(item.actor)) {
        return failedBaseline(hadInterveningReplayWrite);
      }
      const attemptInterfered =
        preJoinInterfered ||
        observedManualWrite ||
        observedInvalidation ||
        observedNonFetchMutation ||
        !observedRealFetchCommit;
      const resolvedQuery = readOnboardingQuery(
        item.queryClient,
        item.queryKey
      );
      const resolvedState = readOnboardingState(
        item.queryClient,
        item.queryKey
      );
      if (
        !attemptInterfered &&
        resolvedQuery &&
        hasAcceptableBaseline(resolvedState)
      ) {
        return {
          acceptedData: resolvedState?.data,
          acceptedQuery: resolvedQuery,
          acceptedUpdateCount: resolvedState?.dataUpdateCount ?? 0,
          hadInterveningReplayWrite,
          ok: true,
        };
      }
    } catch (error) {
      if (!isWorkspaceActorActive(item.actor)) {
        return failedBaseline(hadInterveningReplayWrite);
      }
      if (!isCancelledError(error)) {
        return failedBaseline(hadInterveningReplayWrite);
      }
    } finally {
      unsubscribe();
    }
  }
  if (isWorkspaceActorActive(item.actor)) {
    invalidateOnboardingKey(item.queryClient, item.queryKey);
  }
  return failedBaseline(hadInterveningReplayWrite);
}

async function dispatchOnboardingUpdate(
  item: QueuedOnboardingUpdate
): Promise<DispatchOutcome> {
  if (!isWorkspaceActorActive(item.actor)) return { kind: 'done' };

  const coord = getOnboardingActorCoordination(item.actor);
  const readState = () => readOnboardingState(item.queryClient, item.queryKey);
  const previousQuery = readOnboardingQuery(item.queryClient, item.queryKey);
  const previousState = readState();
  const previousData = previousState?.data;
  const previousUpdatedAt = previousState?.dataUpdatedAt;
  const previousInvalidated = Boolean(previousState?.isInvalidated);
  const payload = buildOnboardingPayload(
    previousData,
    previousState?.dataUpdateCount ?? 0,
    coord.replaySeq,
    item.intent
  );
  if (!payload) return { kind: 'done' };

  const watch = watchOnboardingPatchInterference(
    item.queryClient,
    item.queryKey
  );

  let expectedData = previousData;
  let expectedUpdateCount = previousState?.dataUpdateCount ?? 0;
  let expectedQuery = previousQuery;
  const hadOptimisticWrite =
    previousData !== undefined && previousData !== null;

  if (hadOptimisticWrite) {
    const optimistic: ConnectedOnboardingProgress = {
      ...previousData,
      ...payload,
    };
    const nextExpectedCount = expectedUpdateCount + 1;
    watch.setOwnedWrite(nextExpectedCount);
    try {
      item.queryClient.setQueryData(item.queryKey, optimistic);
    } finally {
      watch.clearOwnedWrite();
    }
    const writtenState = readState();
    expectedData = writtenState?.data;
    expectedUpdateCount = nextExpectedCount;
    expectedQuery = readOnboardingQuery(item.queryClient, item.queryKey);
  }

  const preSendQuery = readOnboardingQuery(item.queryClient, item.queryKey);
  const preSendState = readState();
  const preSendTracker = readOnboardingFetchTracker(
    item.queryClient,
    item.queryKey
  );
  if (!isWorkspaceActorActive(item.actor)) {
    watch.unsubscribe();
    return { kind: 'done' };
  }
  const preSendInvalidated =
    Boolean(preSendState?.isInvalidated) || watch.didInvalidateOrError();
  const preSendDiverged =
    watch.didExternalWrite() ||
    preSendQuery !== expectedQuery ||
    !Object.is(preSendState?.data, expectedData) ||
    (preSendState?.dataUpdateCount ?? 0) !== expectedUpdateCount;
  const preSendUnusable =
    preSendInvalidated ||
    preSendDiverged ||
    (hadOptimisticWrite &&
      isOnboardingBaselineStale(
        preSendState,
        preSendTracker,
        isOnboardingActorUncertain(item.queryClient, item.queryKey)
      ));
  if (preSendUnusable) {
    watch.unsubscribe();
    let ownRollbackCount: number | undefined;
    if (hadOptimisticWrite && !preSendDiverged) {
      item.queryClient.setQueryData(
        item.queryKey,
        previousData,
        previousUpdatedAt !== undefined
          ? { updatedAt: previousUpdatedAt }
          : undefined
      );
      ownRollbackCount = readState()?.dataUpdateCount ?? 0;
    }
    invalidateOnboardingKey(item.queryClient, item.queryKey);
    markOnboardingActorUncertain(item.queryClient, item.queryKey);
    return { kind: 'retry', ownRollbackCount };
  }

  const isUnchangedActiveEntry = () => {
    if (!isWorkspaceActorActive(item.actor)) return false;
    const currentState = readState();
    return (
      Object.is(currentState?.data, expectedData) &&
      (currentState?.dataUpdateCount ?? 0) === expectedUpdateCount
    );
  };

  let releaseSettlement = () => {};
  const settlement = new Promise<void>((resolve) => {
    releaseSettlement = resolve;
  });
  coord.inFlightMutations += 1;
  coord.pendingSettlement = settlement;

  try {
    const nextProgress = await updateConnectedOnboardingProgress(payload);
    if (!isWorkspaceActorActive(item.actor)) return { kind: 'done' };
    const hadExternalWrite = watch.didExternalWrite();
    const invalidatedDuringPatch = watch.didInvalidateOrError();
    coord.mutationEpoch += 1;
    if (!isUnchangedActiveEntry() || hadExternalWrite) {
      invalidateOnboardingKey(item.queryClient, item.queryKey);
      markOnboardingActorUncertain(item.queryClient, item.queryKey);
      return { kind: 'done' };
    }
    const ackExpectedCount = (readState()?.dataUpdateCount ?? 0) + 1;
    watch.setOwnedWrite(ackExpectedCount);
    try {
      item.queryClient.setQueryData(item.queryKey, nextProgress);
    } finally {
      watch.clearOwnedWrite();
    }
    const nestedDuringAck =
      watch.didExternalWrite() ||
      (!invalidatedDuringPatch && watch.didInvalidateOrError()) ||
      (readState()?.dataUpdateCount ?? 0) !== ackExpectedCount;
    if (invalidatedDuringPatch) {
      invalidateOnboardingKey(item.queryClient, item.queryKey);
      markOnboardingActorUncertain(item.queryClient, item.queryKey);
    } else if (nestedDuringAck) {
      invalidateOnboardingKey(item.queryClient, item.queryKey);
      markOnboardingActorUncertain(item.queryClient, item.queryKey);
    }
  } catch {
    if (!isWorkspaceActorActive(item.actor)) return { kind: 'done' };
    const invalidatedAtRollback =
      Boolean(readState()?.isInvalidated) || watch.didInvalidateOrError();
    markOnboardingActorUncertain(item.queryClient, item.queryKey);
    if (!isUnchangedActiveEntry()) {
      if (watch.clearedPreExisting || invalidatedAtRollback) {
        invalidateOnboardingKey(item.queryClient, item.queryKey);
      }
      return { kind: 'done' };
    }
    if (!hadOptimisticWrite) {
      if (watch.clearedPreExisting || invalidatedAtRollback) {
        invalidateOnboardingKey(item.queryClient, item.queryKey);
      }
      return { kind: 'done' };
    }
    const rollbackExpectedCount = (readState()?.dataUpdateCount ?? 0) + 1;
    watch.setOwnedWrite(rollbackExpectedCount);
    try {
      item.queryClient.setQueryData(
        item.queryKey,
        previousData,
        previousUpdatedAt !== undefined
          ? { updatedAt: previousUpdatedAt }
          : undefined
      );
    } finally {
      watch.clearOwnedWrite();
    }
    const nestedDuringRollback =
      watch.didExternalWrite() ||
      (!invalidatedAtRollback && watch.didInvalidateOrError()) ||
      (readState()?.dataUpdateCount ?? 0) !== rollbackExpectedCount;
    if (previousInvalidated || invalidatedAtRollback) {
      invalidateOnboardingKey(item.queryClient, item.queryKey);
    } else if (nestedDuringRollback) {
      invalidateOnboardingKey(item.queryClient, item.queryKey);
    }
  } finally {
    watch.unsubscribe();
    coord.inFlightMutations = Math.max(0, coord.inFlightMutations - 1);
    if (coord.pendingSettlement === settlement) {
      coord.pendingSettlement = null;
    }
    releaseSettlement();
  }
  return { kind: 'done' };
}

function enqueueActorOnboardingUpdate(entry: QueuedOnboardingUpdate) {
  void enqueueActorOnboardingTask(entry.actor, async () => {
    let activeEntry = entry;
    let forceRecovery = false;
    for (let dispatchPass = 0; dispatchPass < 4; dispatchPass += 1) {
      const state = readOnboardingState(
        activeEntry.queryClient,
        activeEntry.queryKey
      );
      const tracker = readOnboardingFetchTracker(
        activeEntry.queryClient,
        activeEntry.queryKey
      );
      const actorUncertain = isOnboardingActorUncertain(
        activeEntry.queryClient,
        activeEntry.queryKey
      );
      const needsRecovery =
        forceRecovery ||
        (activeEntry.intent.kind === 'complete' &&
          isOnboardingBaselineStale(state, tracker, actorUncertain)) ||
        (activeEntry.intent.kind === 'close' &&
          activeEntry.intent.clearPersistedReplay &&
          state?.data !== undefined &&
          isOnboardingBaselineStale(state, tracker, actorUncertain));
      if (needsRecovery) {
        const coord = getOnboardingActorCoordination(activeEntry.actor);
        const preRecoveryUpdateCount = state?.dataUpdateCount ?? 0;
        let hadNewerReplayBeforeRecovery =
          Boolean(tracker?.settledManualReplayWrite) ||
          hasNewerReplayRecord(
            state?.data,
            preRecoveryUpdateCount,
            coord.replaySeq,
            activeEntry.intent
          );
        let hadInterveningReplayWrite = false;
        let nextState: ReturnType<typeof readOnboardingState>;
        let baselineVerified = false;
        for (let pass = 0; pass < 4; pass += 1) {
          const recovery = await resolveAuthoritativeBaseline(
            activeEntry,
            true
          );
          if (recovery.hadInterveningReplayWrite) {
            hadInterveningReplayWrite = true;
          }
          if (!recovery.ok) return;
          if (!isWorkspaceActorActive(activeEntry.actor)) return;
          const nextQuery = readOnboardingQuery(
            activeEntry.queryClient,
            activeEntry.queryKey
          );
          nextState = readOnboardingState(
            activeEntry.queryClient,
            activeEntry.queryKey
          );
          const nextTracker = readOnboardingFetchTracker(
            activeEntry.queryClient,
            activeEntry.queryKey
          );
          const acceptedEntryMatches =
            nextQuery === recovery.acceptedQuery &&
            Object.is(nextState?.data, recovery.acceptedData);
          const versionMatched =
            acceptedEntryMatches &&
            (nextState?.dataUpdateCount ?? 0) === recovery.acceptedUpdateCount;
          const nextActorUncertain = isOnboardingActorUncertain(
            activeEntry.queryClient,
            activeEntry.queryKey
          );
          if (
            versionMatched &&
            !isOnboardingBaselineStale(
              nextState,
              nextTracker,
              nextActorUncertain
            )
          ) {
            baselineVerified = true;
            break;
          }
          if (
            nextTracker?.settledManualReplayWrite ||
            (!versionMatched &&
              hasNewerReplayRecord(
                nextState?.data,
                nextState?.dataUpdateCount ?? 0,
                coord.replaySeq,
                activeEntry.intent
              ))
          ) {
            hadNewerReplayBeforeRecovery = true;
          }
        }
        if (!baselineVerified) {
          if (isWorkspaceActorActive(activeEntry.actor)) {
            invalidateOnboardingKey(
              activeEntry.queryClient,
              activeEntry.queryKey
            );
          }
          return;
        }
        const nextUpdateCount = nextState?.dataUpdateCount ?? 0;
        const latestReplayApp = nextState?.data?.replay_app ?? null;
        const serverHasDifferentReplay =
          latestReplayApp !== null &&
          latestReplayApp !== activeEntry.intent.expectedReplayApp;
        const shouldPreserveReplay =
          !activeEntry.intent.clearPersistedReplay ||
          hadNewerReplayBeforeRecovery ||
          hadInterveningReplayWrite ||
          serverHasDifferentReplay;

        if (
          activeEntry.intent.kind === 'close' &&
          (shouldPreserveReplay || latestReplayApp === null)
        ) {
          return;
        }

        const adjustedItem: QueuedOnboardingUpdate = shouldPreserveReplay
          ? {
              ...activeEntry,
              intent: {
                ...activeEntry.intent,
                clearPersistedReplay: false,
              },
            }
          : {
              ...activeEntry,
              intent: {
                ...activeEntry.intent,
                enqueueCacheUpdateCount: nextUpdateCount,
                openCacheUpdateCount: nextUpdateCount,
              },
            };
        const outcome = await dispatchOnboardingUpdate(adjustedItem);
        if (outcome.kind === 'retry') {
          activeEntry = applyOwnRollbackCount(
            adjustedItem,
            outcome.ownRollbackCount
          );
          forceRecovery = true;
          continue;
        }
        return;
      }

      if (state && state.fetchStatus !== 'idle') {
        const cancel = activeEntry.queryClient.cancelQueries(
          { queryKey: activeEntry.queryKey, exact: true },
          { revert: false }
        );
        await cancel.catch(() => undefined);
      }

      const outcome = await dispatchOnboardingUpdate(activeEntry);
      if (outcome.kind === 'retry') {
        activeEntry = applyOwnRollbackCount(
          activeEntry,
          outcome.ownRollbackCount
        );
        forceRecovery = true;
        continue;
      }
      return;
    }
    if (isWorkspaceActorActive(activeEntry.actor)) {
      invalidateOnboardingKey(activeEntry.queryClient, activeEntry.queryKey);
    }
  }).catch(() => undefined);
}

export function AppGuideOverlay() {
  const queryClient = useQueryClient();
  const [occurrence, setOccurrence] = useState<GuideOccurrence | null>(null);
  const [step, setStep] = useState(0);
  const actor = useWorkspaceActor();
  const onboardingQueryKey = useMemo(
    () => connectedOnboardingQueryKey(actor?.actorId),
    [actor?.actorId]
  );
  useIsomorphicLayoutEffect(() => {
    ensureOnboardingFetchTracker(queryClient);
  }, [queryClient]);
  const afterFirstPaint = useAfterFirstPaint();
  const progress = useQuery({
    queryKey: onboardingQueryKey,
    queryFn: ({ signal }) => {
      if (!actor) return Promise.resolve(null);
      return readActorOnboardingProgress(
        actor,
        queryClient,
        onboardingQueryKey,
        signal
      );
    },
    enabled: afterFirstPaint && Boolean(actor),
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    staleTime: ONBOARDING_STALE_TIME_MS,
  });

  useEffect(() => {
    const nextOccurrence = resolvePersistedReplayOccurrence(
      progress.data?.replay_app,
      actor,
      queryClient,
      onboardingQueryKey
    );
    if (!nextOccurrence) return;
    setOccurrence(nextOccurrence);
    setStep(0);
  }, [progress.data?.replay_app, actor, onboardingQueryKey, queryClient]);

  useEffect(() => {
    const replay = (event: Event) => {
      const detail = (event as CustomEvent<ReplayEventDetail>).detail;
      const nextOccurrence = resolveReplayOccurrence(
        detail,
        actor,
        queryClient,
        onboardingQueryKey
      );
      if (!nextOccurrence) return;
      setOccurrence(nextOccurrence);
      setStep(0);
    };

    window.addEventListener('tuturuuu:onboarding-replay', replay);
    return () =>
      window.removeEventListener('tuturuuu:onboarding-replay', replay);
  }, [actor, onboardingQueryKey, queryClient]);

  const appSlug = occurrence?.appSlug ?? null;
  const app = appSlug ? getLaunchableApp(appSlug) : null;
  const mission = appSlug ? getOnboardingMission(appSlug) : null;
  const open = Boolean(app && mission);

  const mountedRef = useRef(true);
  useIsomorphicLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const close = () => {
    if (!mountedRef.current || !isWorkspaceActorActive(actor)) return;
    const intent = buildCloseIntent(
      occurrence,
      actor,
      queryClient,
      onboardingQueryKey
    );
    setOccurrence(null);
    enqueueActorOnboardingUpdate({
      actor,
      intent,
      queryClient,
      queryKey: onboardingQueryKey,
    });
  };

  const complete = () => {
    if (!mountedRef.current || !isWorkspaceActorActive(actor)) return;
    if (!occurrence) return close();
    const intent = buildCompleteIntent(
      occurrence,
      actor,
      queryClient,
      onboardingQueryKey
    );
    setOccurrence(null);
    enqueueActorOnboardingUpdate({
      actor,
      intent,
      queryClient,
      queryKey: onboardingQueryKey,
    });
  };

  return (
    <AppGuideDialog
      appTitle={app?.title}
      onClose={close}
      onComplete={complete}
      onStepChange={setStep}
      open={open}
      requiresConfirmation={mission?.safety === 'confirmation_required'}
      step={step}
    />
  );
}
