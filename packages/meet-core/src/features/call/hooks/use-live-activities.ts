'use client';

import type { MeetLiveRoomActivity } from '@tuturuuu/realtime/meet';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { LiveActivityActions } from '../lib/live-activity-actions';
import {
  activityGrant,
  canOpenPersonalActivities,
  canRunLiveEntry,
  canRunRoomActivities,
  canStartActivityKind,
  grantableParticipants,
  type LiveActivitiesView,
  liveActivitiesEnabled,
  liveHereCount,
  selectLiveActivities,
} from '../lib/live-activities-state';

type Snapshot = { view: LiveActivitiesView; actions: LiveActivityActions };

// The call shell renders the dock, the stage and the panels as siblings, so
// the room's live activities reach them through one store, like the room
// controls do.
let current: Snapshot | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Publishes the admitted room's live activities; null clears them. */
export function syncLiveActivities(next: Snapshot | null) {
  current = next;
  notify();
}

/**
 * Keeps the store in step with the room while this person is admitted to a
 * room that lists live activities.
 */
export function useLiveActivitiesBridge(
  actions: LiveActivityActions,
  state: LiveActivitiesView & { admission: string; ended: boolean }
) {
  const enabled =
    state.admission === 'admitted' &&
    !state.ended &&
    liveActivitiesEnabled(state);
  const { settingsFeatures, roomActivities, selfUserId, role, classRole } =
    state;
  const { participants, settings } = state;
  const personalActivities = settings.personalActivities;
  useEffect(() => {
    if (!enabled) return;
    const snapshot: Snapshot = {
      actions,
      view: {
        settingsFeatures,
        roomActivities,
        selfUserId,
        role,
        classRole,
        participants,
        settings: { personalActivities },
      },
    };
    syncLiveActivities(snapshot);
    return () => {
      if (current === snapshot) syncLiveActivities(null);
    };
  }, [
    enabled,
    actions,
    settingsFeatures,
    roomActivities,
    selfUserId,
    role,
    classRole,
    participants,
    personalActivities,
  ]);
}

export type LiveActivitiesApi = LiveActivityActions & {
  live: readonly MeetLiveRoomActivity[];
  /** Host or co-host: runs every live activity and sets start grants. */
  runs: boolean;
  canOpenPersonal: boolean;
  canStart: (activityId: string) => boolean;
  canRun: (entry: MeetLiveRoomActivity | undefined) => boolean;
  entryOf: (activityId: string) => MeetLiveRoomActivity | undefined;
  grantOf: (activityId: string) => { all: boolean; userIds: string[] };
  grantable: () => ReturnType<typeof grantableParticipants>;
  hereCount: (activityId: string) => { count: number; total: number };
  nameOf: (userId: string) => string | undefined;
};

/**
 * The room's live activities and what this person may do with them. Null
 * unless the admitted room lists live activities, so callers keep the
 * activity UI rooms had before.
 */
export function useLiveActivities(): LiveActivitiesApi | null {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => current,
    () => null
  );
  return useMemo(() => {
    if (!snapshot) return null;
    const { view, actions } = snapshot;
    const live = selectLiveActivities(view);
    return {
      ...actions,
      live,
      runs: canRunRoomActivities(view),
      canOpenPersonal: canOpenPersonalActivities(view),
      canStart: (activityId) => canStartActivityKind(view, activityId),
      canRun: (entry) => canRunLiveEntry(view, entry),
      entryOf: (activityId) => live.find((entry) => entry.id === activityId),
      grantOf: (activityId) => activityGrant(view, activityId),
      grantable: () => grantableParticipants(view),
      hereCount: (activityId) => liveHereCount(view, activityId),
      nameOf: (userId) => view.participants[userId]?.displayName,
    };
  }, [snapshot]);
}
