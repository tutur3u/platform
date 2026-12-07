'use client';

import { useCallback, useMemo, useState } from 'react';
import { useLiveActivities } from '../hooks/use-live-activities';
import { browsableTools } from '../tools/use-meet-tools';
import { allowedToolIds, isActivityAvailable } from './availability';

/**
 * Which activities may be on the stage right now. Browsable tools follow the
 * person's current role and room settings; tools a host opened for them are
 * kept for this session only and never saved.
 */
export function useStageAvailability({
  live,
  collaboration,
  board,
  classroom,
  tools,
}: {
  live: boolean;
  collaboration: boolean;
  /** May open the Tuturuuu Whiteboard; follows `collaboration` when unset. */
  board?: boolean;
  classroom: boolean;
  tools: { available: boolean; activitiesOnly: boolean };
}) {
  // Only entries the room lists as live, and kinds granted to this person,
  // open past the room's tool visibility; the key keeps ids stable between
  // snapshots that change nothing here.
  const liveApi = useLiveActivities();
  const liveKey = liveApi
    ? [...liveApi.openable, ...liveApi.granted].join('|')
    : '';
  const liveIds = useMemo(() => (liveKey ? liveKey.split('|') : []), [liveKey]);
  const [summoned, setSummoned] = useState<readonly string[]>([]);
  const browsable = browsableTools({
    available: tools.available,
    enabled: live,
    activitiesOnly: tools.activitiesOnly,
  })
    .map((tool) => tool.id)
    .join('|');
  const toolIds = useMemo(
    () => allowedToolIds(browsable ? browsable.split('|') : [], summoned),
    [browsable, summoned]
  );
  const isAvailable = useCallback(
    (activityId: string) =>
      isActivityAvailable(activityId, {
        live,
        collaboration,
        board,
        classroom,
        toolIds,
        liveIds,
      }),
    [live, collaboration, board, classroom, toolIds, liveIds]
  );
  const summon = useCallback(
    (activityId: string) =>
      setSummoned((current) =>
        current.includes(activityId) ? current : [...current, activityId]
      ),
    []
  );
  return { isAvailable, summon };
}
