'use client';

import type { MeetTogetherPlan } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import type { Timeblock } from '@tuturuuu/types/primitives/Timeblock';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import AllAvailabilities from './all-availabilities';
import AvailabilityPlanner from './availability-planner';
import { GroupControls, PaintActions } from './availability-toolbars';

type AvailabilityMode = 'everyone' | 'mine';

interface UnifiedAvailabilityProps {
  plan: MeetTogetherPlan;
  timeblocks: Timeblock[];
  peakOnly: boolean;
  onPeakOnlyChange: (peakOnly: boolean) => void;
}

/**
 * The availability card: a group heatmap, or the viewer's own paintable grid.
 * Painting needs an identity, so choosing "mine" without one opens the
 * account switcher instead. Without an identity, or once the plan is
 * finalized, the group view shows, even if either changes while someone is
 * painting, so choosing "mine" again always reaches the switcher. Tabs activate
 * on explicit selection so arrowing across them never opens the switcher.
 */
export default function UnifiedAvailability({
  plan,
  timeblocks,
  peakOnly,
  onPeakOnlyChange,
}: UnifiedAvailabilityProps) {
  const t = useTranslations('meet-together-plan-details');
  const headingId = useId();
  const { user, setDisplayMode } = useTimeBlocking();
  const [requestedMode, setRequestedMode] =
    useState<AvailabilityMode>('everyone');
  const mode: AvailabilityMode =
    plan.is_confirmed || !user ? 'everyone' : requestedMode;

  const changeMode = (next: string) => {
    if (next !== 'mine') return setRequestedMode('everyone');
    if (!user) return setDisplayMode('account-switcher');
    onPeakOnlyChange(false);
    setRequestedMode('mine');
  };

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 rounded-xl border bg-card"
    >
      <h2 id={headingId} className="sr-only">
        {t('availability_canvas')}
      </h2>
      <Tabs value={mode} onValueChange={changeMode} activationMode="manual">
        <div className="flex flex-col gap-3 border-b px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <TabsList
            aria-labelledby={headingId}
            className="grid w-full grid-cols-2 sm:w-auto"
          >
            <TabsTrigger value="everyone">{t('everyone')}</TabsTrigger>
            <TabsTrigger value="mine" disabled={plan.is_confirmed}>
              {t('mine')}
            </TabsTrigger>
          </TabsList>
          {mode === 'mine' ? (
            <PaintActions />
          ) : (
            <GroupControls
              peakOnly={peakOnly}
              onPeakOnlyChange={onPeakOnlyChange}
            />
          )}
        </div>
        <TabsContent
          value="everyone"
          className="px-3 pb-3 pt-1 sm:px-5 sm:pt-3 sm:pb-5"
        >
          <AllAvailabilities
            plan={plan}
            timeblocks={timeblocks}
            showBestTimes={peakOnly}
          />
        </TabsContent>
        <TabsContent
          value="mine"
          className="px-3 pb-3 pt-1 sm:px-5 sm:pt-3 sm:pb-5"
        >
          <AvailabilityPlanner plan={plan} timeblocks={[]} disabled={!user} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
