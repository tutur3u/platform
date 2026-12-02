'use client';

import {
  Building2,
  Captions,
  Check,
  ClipboardCheck,
  type LucideIcon,
  Minus,
  Sparkles,
} from '@tuturuuu/icons';
import { workspaceTierBadgeClassName } from '@tuturuuu/ui/custom/workspace-tier-badge';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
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

const TIER_INTERACTION: Record<string, string> = {
  PLUS: 'hover:bg-dynamic-blue/15 data-[state=open]:bg-dynamic-blue/15',
  PRO: 'hover:bg-dynamic-purple/15 data-[state=open]:bg-dynamic-purple/15',
  MAX: 'hover:bg-dynamic-yellow/15 data-[state=open]:bg-dynamic-yellow/15',
  ULTRA: 'hover:bg-dynamic-yellow/15 data-[state=open]:bg-dynamic-yellow/15',
  ENTERPRISE:
    'hover:bg-dynamic-yellow/15 data-[state=open]:bg-dynamic-yellow/15',
};

/** Meet AI runs on paid workspace tiers; Free workspaces get none of it. */
export function meetingTierFeatures(tier: string): MeetingTierFeatures {
  const paid = tier !== 'FREE';
  return { transcription: paid, mira: paid, assessments: paid };
}

/**
 * The meeting workspace's tier inside the call bar's status cluster. The slot
 * collapses via `empty:hidden` while the tier is unknown, and renders a
 * full-height pill segment matching the dock controls once loaded.
 */
export function MeetingTierBadge({
  workspaceName,
  tier,
  features,
  align = 'start',
  className,
}: {
  workspaceName?: string | null;
  tier?: string | null;
  features?: Partial<MeetingTierFeatures>;
  align?: 'start' | 'end';
  className?: string;
}) {
  const t = useTranslations('meet.call.workspace_tier');
  const included = tier ? { ...meetingTierFeatures(tier), ...features } : null;
  const details =
    tier && included ? (
      <div className="space-y-1.5 text-sm">
        <p className="font-medium">{t('tier', { tier })}</p>
        {workspaceName && (
          <p className="flex items-center gap-1.5 text-xs opacity-80">
            <Building2 aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">
              {t('source_workspace', { workspace: workspaceName })}
            </span>
          </p>
        )}
        <p className="pt-1 font-medium text-xs">{t('ai_features')}</p>
        <ul className="space-y-1 text-xs">
          {FEATURES.map(({ key, icon: Icon }) => {
            const on = included[key];
            const State = on ? Check : Minus;
            return (
              <li
                className={cn('flex items-center gap-1.5', !on && 'opacity-60')}
                key={key}
              >
                <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="flex-1">{t(key)}</span>
                <State aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="sr-only">
                  {on ? t('included') : t('not_included')}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;

  return (
    <span
      className={cn(
        'inline-flex h-full shrink-0 items-center empty:hidden',
        className
      )}
      data-testid="meeting-tier-slot"
    >
      {tier && details && (
        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <button
                  aria-label={
                    workspaceName
                      ? t('label', { workspace: workspaceName, tier })
                      : t('tier', { tier })
                  }
                  className={cn(
                    'inline-flex h-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 font-semibold text-xs tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                    workspaceTierBadgeClassName(tier),
                    TIER_INTERACTION[tier] ??
                      'hover:bg-muted data-[state=open]:bg-muted'
                  )}
                  data-slot="meeting-tier-badge"
                  type="button"
                >
                  {tier !== 'FREE' && (
                    <Sparkles
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                  )}
                  {tier}
                </button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs" side="top">
              {details}
            </TooltipContent>
          </Tooltip>
          <PopoverContent align={align} className="w-auto max-w-xs">
            {details}
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}

/** The badge for a call, from the meeting's workspace plan read. */
export function MeetingTierBadgeContainer({
  meetingId,
  workspaceName,
  align = 'start',
}: {
  meetingId: string;
  workspaceName?: string | null;
  align?: 'start' | 'end';
}) {
  const query = useMeetingWorkspaceTier(meetingId);
  const plan = query.data;
  return (
    <MeetingTierBadge
      align={align}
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
      workspaceName={workspaceName ?? plan?.workspaceName}
    />
  );
}
