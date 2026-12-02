'use client';

import type { MeetTogetherPlan } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import type { Timeblock } from '@tuturuuu/types/primitives/Timeblock';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { memo, useMemo } from 'react';
import DatePlanner from './date-planner';

/** The group heatmap, with the viewer's unsaved paint merged over their saved blocks. */
function AllAvailabilities({
  plan,
  timeblocks,
  showBestTimes = false,
  onBestTimesStatusByDateAction,
}: {
  plan: MeetTogetherPlan;
  timeblocks: Timeblock[];
  showBestTimes?: boolean;
  onBestTimesStatusByDateAction?: (status: Record<string, boolean>) => void;
}) {
  const { user, selectedTimeBlocks } = useTimeBlocking();

  const localTimeblocks = useMemo(
    () => [
      ...timeblocks.filter((tb) => tb.user_id !== user?.id),
      ...selectedTimeBlocks.data.map((tb) => ({ ...tb, user_id: user?.id })),
    ],
    [timeblocks, user?.id, selectedTimeBlocks.data]
  );

  return (
    <DatePlanner
      timeblocks={localTimeblocks}
      dates={plan.dates}
      start={plan.start_time}
      end={plan.end_time}
      showBestTimes={showBestTimes}
      onBestTimesStatusByDateAction={onBestTimesStatusByDateAction}
    />
  );
}

export default memo(AllAvailabilities);
