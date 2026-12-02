'use client';

import { Activity, CalendarClock, Users } from '@tuturuuu/icons';
import type {
  MeetFinalizedTimeframe,
  MeetTogetherPlan,
  PlanUser,
} from '@tuturuuu/types/primitives/MeetTogetherPlan';
import type { GetPollsForPlanResult } from '@tuturuuu/types/primitives/Poll';
import type { Timeblock } from '@tuturuuu/types/primitives/Timeblock';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import AgendaDetails from './agenda-details';
import { GuestPasswordReset } from './guest-password-reset';
import { MeetInsightsPanel } from './meet-insights-panel';
import { MeetSuggestionsPanel } from './meet-suggestions-panel';
import { PlanHeader } from './plan-header';
import PlanLogin from './plan-login';
import SidebarDisplay from './sidebar-display';
import StickyBottomIndicator from './sticky-bottom-indicator';
import UnifiedAvailability from './unified-availability';

interface PlanDetailsClientProps {
  plan: MeetTogetherPlan;
  polls: GetPollsForPlanResult | null;
  users: PlanUser[];
  timeblocks: Timeblock[];
  finalizedTimeframes: MeetFinalizedTimeframe[];
  isCreator: boolean;
  isRefreshing: boolean;
  baseUrl: string;
  planBaseUrl?: string;
  planReturnPath?: string;
}

export default function PlanDetailsClient({
  plan,
  users,
  polls,
  timeblocks,
  finalizedTimeframes,
  isCreator,
  isRefreshing,
  baseUrl,
  planBaseUrl,
  planReturnPath,
}: PlanDetailsClientProps) {
  const t = useTranslations('meet-together-plan-details');
  const { isDirty } = useTimeBlocking();
  const [peakOnly, setPeakOnly] = useState(false);

  const downloadAsPNG = useCallback(async () => {
    const element = document.getElementById('plan-ref');
    if (!element) throw new Error('Plan element not found');
    const html2canvas = (await import('html2canvas-pro')).default;
    const canvas = await html2canvas(element, {
      useCORS: true,
      allowTaint: true,
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      scale: 1,
      logging: false,
    });
    const link = document.createElement('a');
    link.download = `tuturuuu-meet-${plan.id}.png`;
    link.href = canvas.toDataURL('image/png', 2);
    link.click();
  }, [plan.id]);

  return (
    <>
      <main className="min-h-dvh w-full bg-background text-foreground">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
          <PlanHeader
            plan={plan}
            isRefreshing={isRefreshing}
            onDownload={downloadAsPNG}
            planBaseUrl={planBaseUrl}
            planReturnPath={planReturnPath}
          />

          <div id="plan-ref">
            <Tabs defaultValue="availability">
              <TabsList className="grid w-full grid-cols-3 sm:w-fit">
                <TabsTrigger value="availability">
                  <CalendarClock />
                  <span className="hidden sm:inline">{t('availability')}</span>
                  <span className="sm:hidden">{t('times')}</span>
                </TabsTrigger>
                <TabsTrigger value="suggestions">
                  <Activity />
                  {t('suggestions')}
                </TabsTrigger>
                <TabsTrigger value="insights">
                  <Users />
                  {t('insights')}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="availability" className="pt-3">
                <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
                  <UnifiedAvailability
                    plan={plan}
                    timeblocks={timeblocks}
                    peakOnly={peakOnly}
                    onPeakOnlyChange={setPeakOnly}
                  />
                  <aside className="xl:sticky xl:top-6">
                    <SidebarDisplay plan={plan} polls={polls} users={users} />
                  </aside>
                </div>
              </TabsContent>

              <TabsContent value="suggestions" className="pt-3">
                <MeetSuggestionsPanel
                  plan={plan}
                  users={users}
                  timeblocks={timeblocks}
                  finalizedTimeframes={finalizedTimeframes}
                  isCreator={isCreator}
                />
              </TabsContent>

              <TabsContent value="insights" className="pt-3">
                <MeetInsightsPanel
                  plan={plan}
                  users={users}
                  timeblocks={timeblocks}
                />
              </TabsContent>
            </Tabs>
          </div>

          <AgendaDetails plan={plan} />
          {isCreator && plan.id && <GuestPasswordReset planId={plan.id} />}
        </div>
      </main>
      {isDirty && !plan.is_confirmed && <StickyBottomIndicator />}
      <PlanLogin plan={plan} baseUrl={baseUrl} />
    </>
  );
}
