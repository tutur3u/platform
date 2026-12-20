'use client';

import { type QueryClient, QueryClientContext } from '@tanstack/react-query';
import {
  type ConnectedOnboardingProgress,
  type ConnectedOnboardingUpdate,
  updateConnectedOnboardingProgress,
} from '@tuturuuu/internal-api/onboarding';
import {
  getLaunchableApp,
  getLaunchableAppByHostname,
  resolveLaunchableAppUrl,
} from '@tuturuuu/utils/launchable-apps';
import { useTranslations } from 'next-intl';
import { useContext, useState } from 'react';
import {
  advanceOnboardingReplaySeq,
  connectedOnboardingProgressQueryKey,
  enqueueActorOnboardingTask,
  getOnboardingActorCoordination,
  isWorkspaceActorActive,
  markOnboardingActorUncertain,
  useWorkspaceActor,
  watchOnboardingPatchInterference,
} from '../../../hooks/use-workspace-visibility';
import { SatelliteOnboardingSettingsPanel } from './satellite-onboarding-settings-panel';

type OnboardingRow = ConnectedOnboardingProgress | null;
type OnboardingActor = NonNullable<ReturnType<typeof useWorkspaceActor>>;

// Resolve with host (including port): localhost apps are distinguished only
// by port, and the guide overlay resolves the app the same way.
function currentAppSlug() {
  if (typeof window === 'undefined') return 'platform';
  return getLaunchableAppByHostname(window.location.host)?.slug ?? 'platform';
}

function closeSettingsDialog() {
  window.dispatchEvent(new Event('tuturuuu:settings-dialog-close-intent'));
}

async function runActorOnboardingMutation({
  actor,
  advanceReplaySeq,
  payload,
  queryClient,
}: {
  actor: OnboardingActor;
  advanceReplaySeq?: boolean;
  payload: ConnectedOnboardingUpdate;
  queryClient: QueryClient | null | undefined;
}): Promise<{ acknowledged: OnboardingRow; replaySeq?: number }> {
  let acknowledged: OnboardingRow = null;
  let replaySeq: number | undefined;

  await enqueueActorOnboardingTask(actor, async () => {
    const coord = getOnboardingActorCoordination(actor);
    const queryKey = connectedOnboardingProgressQueryKey(actor.actorId);
    const prePatchUpdateCount =
      queryClient?.getQueryState<OnboardingRow>(queryKey)?.dataUpdateCount ?? 0;
    const watch = queryClient
      ? watchOnboardingPatchInterference(queryClient, queryKey)
      : null;

    let appliedSuccessWrite = false;
    let releaseSettlement = () => {};
    const settlement = new Promise<void>((resolve) => {
      releaseSettlement = resolve;
    });
    coord.inFlightMutations += 1;
    coord.pendingSettlement = settlement;

    try {
      let next: OnboardingRow = null;
      try {
        next = await updateConnectedOnboardingProgress(payload);
      } catch {
        next = null;
      }
      if (!isWorkspaceActorActive(actor)) return;
      acknowledged = next;
      if (acknowledged) {
        coord.mutationEpoch += 1;
        if (advanceReplaySeq) {
          replaySeq = advanceOnboardingReplaySeq(actor);
        }
        if (queryClient) {
          const state = queryClient.getQueryState<OnboardingRow>(queryKey);
          if (state && state.fetchStatus !== 'idle') {
            const isColdUninvalidatedCancel =
              state.data === undefined &&
              !state.isInvalidated &&
              !watch?.didInvalidateOrError() &&
              !watch?.didExternalWrite();
            let cancel: Promise<void>;
            if (isColdUninvalidatedCancel) {
              watch?.setIgnoringColdRevert(true);
              try {
                cancel = queryClient.cancelQueries(
                  { queryKey, exact: true },
                  { revert: true }
                );
              } finally {
                watch?.setIgnoringColdRevert(false);
              }
            } else {
              cancel = queryClient.cancelQueries(
                { queryKey, exact: true },
                { revert: false }
              );
            }
            await cancel.catch(() => undefined);
            if (!isWorkspaceActorActive(actor)) {
              acknowledged = null;
              return;
            }
          }
          const postState = queryClient.getQueryState<OnboardingRow>(queryKey);
          const currentCount = postState?.dataUpdateCount ?? 0;
          const cacheChangedDuringPatch =
            Boolean(watch?.didExternalWrite()) ||
            currentCount !== prePatchUpdateCount;
          if (cacheChangedDuringPatch) {
            appliedSuccessWrite = true;
            markOnboardingActorUncertain(queryClient, queryKey);
            void queryClient.invalidateQueries({
              queryKey,
              exact: true,
              refetchType: 'none',
            });
          } else {
            const hadInvalidationBeforeAck = Boolean(
              watch?.didInvalidateOrError()
            );
            const ackExpectedCount = currentCount + 1;
            watch?.setOwnedWrite(ackExpectedCount);
            try {
              queryClient.setQueryData(queryKey, acknowledged);
            } finally {
              watch?.clearOwnedWrite();
            }
            appliedSuccessWrite = true;
            const postAckState =
              queryClient.getQueryState<OnboardingRow>(queryKey);
            const postAckCount = postAckState?.dataUpdateCount ?? 0;
            const nestedDuringSettingsAck =
              Boolean(watch?.didExternalWrite()) ||
              (!hadInvalidationBeforeAck &&
                Boolean(watch?.didInvalidateOrError())) ||
              postAckCount !== ackExpectedCount;
            if (watch?.didInvalidateOrError()) {
              markOnboardingActorUncertain(queryClient, queryKey);
              void queryClient.invalidateQueries({
                queryKey,
                exact: true,
                refetchType: 'none',
              });
            } else if (nestedDuringSettingsAck) {
              markOnboardingActorUncertain(queryClient, queryKey);
              void queryClient.invalidateQueries({
                queryKey,
                exact: true,
                refetchType: 'none',
              });
            }
          }
        }
      }
    } finally {
      watch?.unsubscribe();
      if (
        !appliedSuccessWrite &&
        queryClient &&
        isWorkspaceActorActive(actor) &&
        (watch?.clearedPreExisting ||
          watch?.didInvalidateOrError() ||
          watch?.didExternalWrite())
      ) {
        markOnboardingActorUncertain(queryClient, queryKey);
        void queryClient.invalidateQueries({
          queryKey,
          exact: true,
          refetchType: 'none',
        });
      }
      coord.inFlightMutations = Math.max(0, coord.inFlightMutations - 1);
      if (coord.pendingSettlement === settlement) {
        coord.pendingSettlement = null;
      }
      releaseSettlement();
    }
  });

  return { acknowledged, replaySeq };
}

export function OnboardingSettingsPanel() {
  const t = useTranslations('onboarding_guide');
  const [pending, setPending] = useState<'replay' | 'restart' | null>(null);
  const queryClient = useContext(QueryClientContext);
  const actor = useWorkspaceActor();

  const replayApp = async () => {
    const appSlug = currentAppSlug();
    const replayActor = actor;
    setPending('replay');

    const payload: ConnectedOnboardingUpdate = {
      dismissed_at: null,
      replay_app: appSlug,
    };
    let acknowledged: OnboardingRow = null;
    let replaySeq: number | undefined;

    if (replayActor) {
      const result = await runActorOnboardingMutation({
        actor: replayActor,
        advanceReplaySeq: true,
        payload,
        queryClient,
      });
      acknowledged = result.acknowledged;
      replaySeq = result.replaySeq;
    } else {
      acknowledged = await updateConnectedOnboardingProgress(payload).catch(
        () => null
      );
    }

    setPending(null);

    if (replayActor && !isWorkspaceActorActive(replayActor)) {
      return;
    }

    closeSettingsDialog();
    let detail: {
      appSlug: string;
      persisted?: boolean;
      replaySeq?: number;
    };
    if (!acknowledged) {
      detail = { appSlug, persisted: false };
    } else if (replaySeq === undefined) {
      detail = { appSlug };
    } else {
      detail = { appSlug, persisted: true, replaySeq };
    }
    window.dispatchEvent(
      new CustomEvent('tuturuuu:onboarding-replay', { detail })
    );
  };

  const restartJourney = async () => {
    const restartActor = actor;
    setPending('restart');

    const payload: ConnectedOnboardingUpdate = {
      completed_missions: [],
      dismissed_at: null,
      goals: [],
      guidance_mode: 'standard',
      journey_revision: 2,
      persona: null,
      // The welcome flow replaces the platform app guide for a full restart.
      replay_app: null,
    };

    if (restartActor) {
      await runActorOnboardingMutation({
        actor: restartActor,
        payload,
        queryClient,
      });
    } else {
      await updateConnectedOnboardingProgress(payload).catch(() => null);
    }

    if (restartActor && !isWorkspaceActorActive(restartActor)) {
      setPending(null);
      return;
    }

    const platform = getLaunchableApp('platform');
    if (!platform) {
      setPending(null);
      return;
    }
    window.location.assign(
      resolveLaunchableAppUrl({
        app: platform,
        currentOrigin: window.location.origin,
        path: '/onboarding',
        searchParams: { replay: '1' },
      })
    );
  };

  const shareFeedback = () => {
    closeSettingsDialog();
    window.dispatchEvent(
      new CustomEvent('tuturuuu:report-problem-open-intent', {
        detail: { context: `onboarding:${currentAppSlug()}` },
      })
    );
  };

  return (
    <SatelliteOnboardingSettingsPanel
      t={t}
      pending={pending}
      replayApp={replayApp}
      restartJourney={restartJourney}
      shareFeedback={shareFeedback}
    />
  );
}
