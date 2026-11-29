'use client';

import { useCallback, useRef, useState } from 'react';
import {
  type ActivityOpenPlacement,
  type ActivityPlacementPreference,
  openActivity,
  readActivityPlacementPreference,
  resolveActivityOpenAction,
  type StageOpenTarget,
  writeActivityPlacementPreference,
} from './activity-open';

export interface PendingActivityOpen {
  id: string;
  label?: string;
  broadcast: boolean;
  afterOpen?: () => void;
}

export interface RequestActivityOpenOptions {
  label?: string;
  /** Broadcast the layout choice to the room when launched by a host. */
  broadcast?: boolean;
  /** Skip prompting and open immediately with this placement. */
  placement?: ActivityOpenPlacement;
  afterOpen?: () => void;
}

/**
 * Coordinates opening activities on the stage when other activities are already
 * open: asks the user ("only this" vs "alongside"), remembers their choice for
 * the session with an option to change, and broadcasts host-launched choices
 * over the room's existing navigation channel.
 */
export function useActivityOpenPrompt({
  stage,
  openIds,
  accountId,
  meetingId,
  canBroadcast = false,
  onHostLaunch,
}: {
  stage: StageOpenTarget;
  openIds: readonly string[];
  accountId: string;
  meetingId: string;
  /** True for hosts/co-hosts when other participants are in the room. */
  canBroadcast?: boolean;
  /** Called to broadcast a host-launched activity's layout choice to the room. */
  onHostLaunch?: (activityId: string, placement: ActivityOpenPlacement) => void;
}) {
  const scopeKey = `${accountId}:${meetingId}`;
  const [stored, setStored] = useState<{
    key: string;
    preference: ActivityPlacementPreference;
  }>(() => ({
    key: scopeKey,
    preference: readActivityPlacementPreference(accountId, meetingId),
  }));
  if (stored.key !== scopeKey) {
    setStored({
      key: scopeKey,
      preference: readActivityPlacementPreference(accountId, meetingId),
    });
  }

  const [pending, setPending] = useState<PendingActivityOpen | null>(null);

  const latestRef = useRef({
    stage,
    openIds,
    preference: stored.preference,
    canBroadcast,
    onHostLaunch,
  });
  latestRef.current = {
    stage,
    openIds,
    preference: stored.preference,
    canBroadcast,
    onHostLaunch,
  };

  const setPreference = useCallback(
    (next: ActivityPlacementPreference) => {
      writeActivityPlacementPreference(accountId, meetingId, next);
      setStored({ key: scopeKey, preference: next });
    },
    [accountId, meetingId, scopeKey]
  );

  const applyOpen = useCallback(
    (
      id: string,
      placement: ActivityOpenPlacement,
      broadcast: boolean,
      afterOpen?: () => void
    ) => {
      const { stage: currentStage, onHostLaunch: hostLaunch } =
        latestRef.current;
      openActivity(currentStage, { id, placement });
      if (broadcast) hostLaunch?.(id, placement);
      afterOpen?.();
    },
    []
  );

  const requestOpen = useCallback(
    (id: string, options: RequestActivityOpenOptions = {}) => {
      const {
        openIds: currentOpenIds,
        preference: rememberedPlacement,
        canBroadcast: hostCanBroadcast,
      } = latestRef.current;
      const broadcast = options.broadcast ?? hostCanBroadcast;
      if (options.placement) {
        applyOpen(id, options.placement, broadcast, options.afterOpen);
        return;
      }
      const decision = resolveActivityOpenAction({
        targetId: id,
        openIds: currentOpenIds,
        rememberedPlacement,
      });
      if (decision.kind === 'focus') {
        applyOpen(
          id,
          'alongside',
          options.broadcast === true,
          options.afterOpen
        );
        return;
      }
      if (decision.kind === 'open') {
        applyOpen(id, decision.placement, broadcast, options.afterOpen);
        return;
      }
      setPending({
        id,
        label: options.label,
        broadcast,
        afterOpen: options.afterOpen,
      });
    },
    [applyOpen]
  );

  const confirmPrompt = useCallback(
    (
      placement: ActivityOpenPlacement,
      options: { remember?: boolean; broadcast?: boolean } = {}
    ) => {
      if (!pending) return;
      if (options.remember) setPreference(placement);
      const shouldBroadcast = options.broadcast ?? pending.broadcast;
      const { id, afterOpen } = pending;
      setPending(null);
      applyOpen(id, placement, shouldBroadcast, afterOpen);
    },
    [applyOpen, pending, setPreference]
  );

  const cancelPrompt = useCallback(() => setPending(null), []);

  return {
    preference: stored.preference,
    setPreference,
    pending,
    canBroadcast,
    requestOpen,
    confirmPrompt,
    cancelPrompt,
  };
}

export type ActivityOpenPromptController = ReturnType<
  typeof useActivityOpenPrompt
>;
