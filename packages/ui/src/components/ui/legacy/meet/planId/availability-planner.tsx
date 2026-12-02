'use client';

import type { MeetTogetherPlan } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import type { Timeblock } from '@tuturuuu/types/primitives/Timeblock';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { useEffect } from 'react';
import DatePlanner from './date-planner';

/**
 * The viewer's own paintable grid; the paint legend sits in its toolbar.
 * The grid can unmount mid-stroke (the plan is finalized or the viewer signs
 * out while dragging), so it drops any unfinished stroke when it leaves.
 */
export default function AvailabilityPlanner({
  plan,
  timeblocks,
  disabled,
}: {
  plan: MeetTogetherPlan;
  timeblocks: Timeblock[];
  disabled?: boolean;
}) {
  const { cancelEditing } = useTimeBlocking();
  useEffect(() => cancelEditing, [cancelEditing]);

  return (
    <DatePlanner
      timeblocks={timeblocks}
      dates={plan.dates}
      start={plan.start_time}
      end={plan.end_time}
      disabled={disabled}
      editable
    />
  );
}
