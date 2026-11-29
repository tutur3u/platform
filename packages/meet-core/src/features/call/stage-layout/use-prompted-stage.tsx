'use client';

import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { useCallback, useMemo, useRef } from 'react';
import { type ActivityStage, viewOfActivity } from './activity-ids';
import type { ActivityOpenPlacement } from './activity-open';
import { ActivityOpenPlacementDialog } from './activity-open-placement-dialog';
import { useActivityOpenPrompt } from './use-activity-open-prompt';
import type { StageLayoutController } from './use-stage-layout';

/**
 * Wraps `StageLayoutController` with the "only this vs alongside" prompt,
 * session preference control, and host room-broadcast wiring.
 */
export function usePromptedStage({
  stage,
  accountId,
  meetingId,
  canBroadcast,
}: {
  stage: StageLayoutController;
  accountId: string;
  meetingId: string;
  canBroadcast: boolean;
}) {
  const summonRef = useRef<
    ((view: MeetRoomView, placement: ActivityOpenPlacement) => void) | null
  >(null);

  const prompt = useActivityOpenPrompt({
    stage,
    openIds: stage.openIds,
    accountId,
    meetingId,
    canBroadcast,
    onHostLaunch: (activityId, placement) => {
      const view = viewOfActivity(activityId);
      if (view) summonRef.current?.(view, placement);
    },
  });

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const requestOpen = prompt.requestOpen;

  const toggle = useCallback(
    (id: string) => {
      if (stageRef.current.isOpen(id)) stageRef.current.close(id);
      else requestOpen(id);
    },
    [requestOpen]
  );

  const revealForRoom = useCallback(
    (id: string, label?: string, afterOpen?: () => void) =>
      requestOpen(id, { label, broadcast: true, afterOpen }),
    [requestOpen]
  );

  const bindSummon = useCallback(
    (fn: (view: MeetRoomView, placement: ActivityOpenPlacement) => void) => {
      summonRef.current = fn;
    },
    []
  );

  const activityStage = useMemo<ActivityStage>(
    () => ({
      isOpen: (id) => stageRef.current.isOpen(id),
      close: (id) => stageRef.current.close(id),
      toggle,
    }),
    [toggle]
  );

  const placementPreference = useMemo(
    () => ({ value: prompt.preference, onChange: prompt.setPreference }),
    [prompt.preference, prompt.setPreference]
  );

  const dialog = (
    <ActivityOpenPlacementDialog
      pending={prompt.pending}
      canBroadcast={prompt.canBroadcast}
      onConfirm={prompt.confirmPrompt}
      onCancel={prompt.cancelPrompt}
    />
  );

  const toggleProp = useCallback(
    (id: string) => ({
      active: stage.isOpen(id),
      toggle: () => toggle(id),
    }),
    [stage, toggle]
  );

  return {
    prompt,
    activityStage,
    placementPreference,
    dialog,
    revealForRoom,
    bindSummon,
    toggleProp,
  };
}
