'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  type ActivityPlacementPreference,
  readActivityPlacementPreference,
  subscribeActivityPlacementPreference,
  writeActivityPlacementPreference,
} from './activity-open';

export interface ActivityPlacementControl {
  value: ActivityPlacementPreference;
  onChange: (next: ActivityPlacementPreference) => void;
}

/**
 * The session's "When opening another activity" choice. Every caller reads
 * and writes the same stored value, so the Activities overview, Settings and
 * the open prompt stay in step.
 */
export function useActivityPlacementPreference(
  accountId: string,
  meetingId: string
): ActivityPlacementControl {
  const value = useSyncExternalStore(
    subscribeActivityPlacementPreference,
    () => readActivityPlacementPreference(accountId, meetingId),
    () => null
  );
  const onChange = useCallback(
    (next: ActivityPlacementPreference) =>
      writeActivityPlacementPreference(accountId, meetingId, next),
    [accountId, meetingId]
  );
  return useMemo(() => ({ value, onChange }), [value, onChange]);
}
