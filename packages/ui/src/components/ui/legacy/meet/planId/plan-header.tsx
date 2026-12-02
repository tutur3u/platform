'use client';

import type { MeetTogetherPlan } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import { Badge } from '@tuturuuu/ui/badge';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import EditPlanDialog from '@tuturuuu/ui/legacy/meet/edit-plan-dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { planTimezoneLabel } from '../lib/plan-timezone';
import LoggedInAsButton from './logged-in-as-button';
import UtilityButtons from './utility-buttons';

interface PlanHeaderProps {
  plan: MeetTogetherPlan;
  isRefreshing: boolean;
  onDownload: () => Promise<void>;
  planBaseUrl?: string;
  planReturnPath?: string;
}

/** Plan identity, status, sharing and the acting account in one page header. */
export function PlanHeader({
  plan,
  isRefreshing,
  onDownload,
  planBaseUrl,
  planReturnPath,
}: PlanHeaderProps) {
  const t = useTranslations('meet-together-plan-details');
  const { resetLocalTimeblocks, user } = useTimeBlocking();
  const canEdit = user?.id === plan.creator_id && !plan.is_confirmed;

  return (
    <header className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={plan.is_confirmed ? 'default' : 'secondary'}>
            {plan.is_confirmed ? t('finalized') : t('collecting_availability')}
          </Badge>
          <Badge variant="outline">
            {t('minutes_short', { count: plan.duration_minutes ?? 60 })}
          </Badge>
          {plan.timezone ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="outline">
                  {planTimezoneLabel(plan.timezone)}
                </Badge>
              </TooltipTrigger>
              <TooltipContent>{plan.timezone}</TooltipContent>
            </Tooltip>
          ) : (
            <Badge variant="outline">{t('legacy_fixed_offset')}</Badge>
          )}
          <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
            <span
              aria-hidden
              className={cn(
                'size-1.5 rounded-full',
                isRefreshing
                  ? 'animate-pulse bg-primary'
                  : 'bg-muted-foreground/40'
              )}
            />
            {isRefreshing ? t('refreshing') : t('up_to_date')}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <h1 className="text-balance font-semibold text-2xl tracking-tight">
            {plan.name || t('untitled_meeting')}
          </h1>
          {canEdit ? (
            <EditPlanDialog
              plan={plan}
              onSuccess={resetLocalTimeblocks}
              returnPath={planReturnPath}
            />
          ) : null}
        </div>
        {plan.description ? (
          <p className="max-w-3xl text-pretty text-muted-foreground text-sm">
            {plan.description}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 lg:items-end">
        <UtilityButtons
          plan={plan}
          handlePNG={onDownload}
          planBaseUrl={planBaseUrl}
        />
        <LoggedInAsButton />
      </div>
    </header>
  );
}
