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
import { shouldShowMeetingUpgradeHint } from '../lib/room-countdown-policy';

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

/** Compact Sorbet tier pill rendered inside the meeting info tooltip/popover. */
export function MeetingTierPill({
  tier,
  className,
}: {
  tier: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-semibold text-xs tracking-wide',
        workspaceTierBadgeClassName(tier),
        className
      )}
      data-slot="meeting-tier-pill"
    >
      {tier !== 'FREE' && (
        <Sparkles aria-hidden="true" className="size-3 shrink-0" />
      )}
      {tier}
    </span>
  );
}

/** Plan header + workspace provenance + AI features; optional footer upgrade hint. */
export function MeetingPlanPopoverDetails({
  tier,
  workspaceName,
  features,
  showUpgradeHint: includeUpgradeHint = true,
}: {
  tier: string;
  workspaceName?: string | null;
  features?: Partial<MeetingTierFeatures>;
  showUpgradeHint?: boolean;
}) {
  const t = useTranslations('meet.call.workspace_tier');
  const included = { ...meetingTierFeatures(tier), ...features };
  const showUpgradeHint =
    includeUpgradeHint && shouldShowMeetingUpgradeHint(tier);

  return (
    <div className="space-y-2.5 text-sm">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <p className="font-medium text-foreground text-xs leading-tight">
            {t('tier', { tier })}
          </p>
          <MeetingTierPill tier={tier} />
        </div>
        {workspaceName && (
          <p className="flex items-center gap-1 text-muted-foreground text-xs">
            <Building2 aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">
              {t('source_workspace', { workspace: workspaceName })}
            </span>
          </p>
        )}
      </div>

      <div className="space-y-1">
        <p className="font-medium text-muted-foreground text-xs">
          {t('ai_features')}
        </p>
        <ul className="space-y-1 text-xs">
          {FEATURES.map(({ key, icon: Icon }) => {
            const on = included[key];
            const State = on ? Check : Minus;
            return (
              <li
                className={cn(
                  'flex items-center gap-1.5',
                  on ? 'text-foreground' : 'text-muted-foreground/75'
                )}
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

      {showUpgradeHint && <MeetingUpgradeHintBanner />}
    </div>
  );
}

/** Calm Sorbet upgrade callout rendered at the bottom of the popover for Free rooms. */
export function MeetingUpgradeHintBanner() {
  const t = useTranslations('meet.call.workspace_tier');
  return (
    <p
      className="flex items-start gap-1.5 rounded-lg bg-muted/70 px-2.5 py-2 text-muted-foreground text-xs leading-snug"
      data-slot="meeting-upgrade-hint"
    >
      <Sparkles
        aria-hidden="true"
        className="mt-0.5 size-3.5 shrink-0 text-foreground/70"
      />
      <span>{t('upgrade_hint')}</span>
    </p>
  );
}

/**
 * Standalone tier badge component retained for direct callers and tests.
 * In-meeting chrome surfaces the tier exclusively inside `RoomCountdown`'s
 * tooltip and popover rather than mounting this badge in the call bar.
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
  const details = tier ? (
    <MeetingPlanPopoverDetails
      features={features}
      tier={tier}
      workspaceName={workspaceName}
    />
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
            <TooltipContent className="w-64 max-w-xs p-3" side="top">
              {details}
            </TooltipContent>
          </Tooltip>
          <PopoverContent align={align} className="w-72 max-w-xs p-3">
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
