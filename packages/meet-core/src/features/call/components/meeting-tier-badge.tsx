'use client';

import {
  Captions,
  ClipboardCheck,
  type LucideIcon,
  Minus,
  Sparkles,
  Check,
} from '@tuturuuu/icons';
import { WorkspaceTierBadge } from '@tuturuuu/ui/custom/workspace-tier-badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useMeetingWorkspaceTier } from '../../meeting-ai/use-meeting-workspace-tier';

export type MeetingAiFeature = 'transcription' | 'mira' | 'assessments';

export type MeetingTierFeatures = Record<MeetingAiFeature, boolean>;

const FEATURES: { key: MeetingAiFeature; icon: LucideIcon }[] = [
  { key: 'transcription', icon: Captions },
  { key: 'mira', icon: Sparkles },
  { key: 'assessments', icon: ClipboardCheck },
];

/** Meet AI runs on paid workspace tiers; Free workspaces get none of it. */
export function meetingTierFeatures(tier: string): MeetingTierFeatures {
  const paid = tier !== 'FREE';
  return { transcription: paid, mira: paid, assessments: paid };
}

/**
 * The meeting workspace's tier inside the call bar's clocks. The slot keeps a
 * fixed width, so the badge appearing after its query never moves the people
 * count or context beside it; an unknown tier leaves the slot empty.
 */
export function MeetingTierBadge({
  workspaceName,
  tier,
  features,
  className,
}: {
  workspaceName?: string | null;
  tier?: string | null;
  features?: Partial<MeetingTierFeatures>;
  className?: string;
}) {
  const t = useTranslations('meet.call.workspace_tier');
  const included = tier ? { ...meetingTierFeatures(tier), ...features } : null;
  return (
    <span
      className={cn('inline-flex w-18 shrink-0 items-center', className)}
      data-testid="meeting-tier-slot"
    >
      {tier && included && (
        <Tooltip>
          <TooltipTrigger asChild>
            <WorkspaceTierBadge
              aria-label={
                workspaceName
                  ? t('label', { workspace: workspaceName, tier })
                  : t('tier', { tier })
              }
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="cursor-default focus-visible:outline-none"
              role="button"
              tabIndex={0}
              tier={tier}
            />
          </TooltipTrigger>
          <TooltipContent className="max-w-xs" side="top">
            <div className="space-y-1.5">
              {workspaceName && (
                <p className="truncate font-medium">{workspaceName}</p>
              )}
              <p
                className={cn(
                  workspaceName ? 'text-xs opacity-80' : 'font-medium'
                )}
              >
                {t('tier', { tier })}
              </p>
              <p className="pt-1 font-medium text-xs">{t('ai_features')}</p>
              <ul className="space-y-1 text-xs">
                {FEATURES.map(({ key, icon: Icon }) => {
                  const on = included[key];
                  const State = on ? Check : Minus;
                  return (
                    <li
                      className={cn(
                        'flex items-center gap-1.5',
                        !on && 'opacity-60'
                      )}
                      key={key}
                    >
                      <Icon aria-hidden="true" className="size-3.5" />
                      <span className="flex-1">{t(key)}</span>
                      <State aria-hidden="true" className="size-3.5" />
                      <span className="sr-only">
                        {on ? t('included') : t('not_included')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

/** The badge for a call, from the meeting's workspace plan read. */
export function MeetingTierBadgeContainer({
  meetingId,
  workspaceName,
}: {
  meetingId: string;
  workspaceName?: string | null;
}) {
  const query = useMeetingWorkspaceTier(meetingId);
  const plan = query.data;
  return (
    <MeetingTierBadge
      features={
        plan
          ? {
              transcription: plan.features.liveTranscription,
              mira: plan.features.mira,
              assessments: plan.features.liveAssessments,
            }
          : undefined
      }
      tier={plan?.tier}
      workspaceName={workspaceName}
    />
  );
}
