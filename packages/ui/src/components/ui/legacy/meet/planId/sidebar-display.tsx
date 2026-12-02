'use client';

import type {
  MeetTogetherPlan,
  PlanUser,
} from '@tuturuuu/types/primitives/MeetTogetherPlan';
import type { GetPollsForPlanResult } from '@tuturuuu/types/primitives/Poll';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { PlanDetailsPollContent } from '../../polls/poll-display';
import PlanUserFilterAccordion from './plan-user-filter-accordion';

export interface SidebarDisplayProps {
  plan: MeetTogetherPlan;
  polls: GetPollsForPlanResult | null;
  users: PlanUser[];
}

/** Participants (which also filter the grid) above the plan's polls. */
export default function SidebarDisplay({
  plan,
  polls,
  users,
}: SidebarDisplayProps) {
  const t = useTranslations();
  const participantsId = useId();
  const pollsId = useId();
  const { user, originalPlatformUser } = useTimeBlocking();
  const isCreator = user?.id === plan.creator_id;

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby={participantsId} className="space-y-3">
        <h2
          id={participantsId}
          className="flex items-baseline gap-2 font-semibold text-base tracking-tight"
        >
          {t('meet-together-plan-details.participants')}
          <span className="font-normal text-muted-foreground text-sm tabular-nums">
            {users.length}
          </span>
        </h2>
        <PlanUserFilterAccordion
          users={users}
          isCreator={isCreator}
          platformUser={originalPlatformUser}
          planId={plan.id}
        />
      </section>
      <section aria-labelledby={pollsId} className="space-y-3">
        <h2 id={pollsId} className="font-semibold text-base tracking-tight">
          {t('ws-polls.plural')}
        </h2>
        <div className="rounded-xl border bg-card p-3">
          <PlanDetailsPollContent
            plan={plan}
            isCreator={isCreator}
            platformUser={originalPlatformUser}
            polls={polls}
          />
        </div>
      </section>
    </div>
  );
}
