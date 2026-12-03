'use client';

import { useQuery } from '@tanstack/react-query';
import {
  type MeetAiUsageFeature,
  type MeetAiUsageResponse,
  readMeetAiUsage,
} from '@tuturuuu/internal-api/meet-ai-usage';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';

export const meetAiUsageKey = (meetingId: string) =>
  ['meet-ai-usage', meetingId] as const;

type Usage = Extract<MeetAiUsageResponse, { status: 'ok' }>;
type FeatureGroup = 'chat' | 'voice' | 'notes' | 'other';

const FEATURE_GROUPS: Record<string, FeatureGroup> = {
  chat: 'chat',
  meet_room_chat: 'chat',
  meet_private_chat: 'chat',
  voice_live: 'voice',
  meet_live_private: 'voice',
  meet_room_voice: 'voice',
  meet_notes: 'notes',
  meet_transcription: 'notes',
};

/** Folds billing feature names into the few groups a host reads. */
export function groupMeetAiUsage(features: readonly MeetAiUsageFeature[]) {
  const groups = new Map<FeatureGroup, { credits: number; requests: number }>();
  for (const { feature, credits, requests } of features) {
    const group = FEATURE_GROUPS[feature] ?? 'other';
    const entry = groups.get(group) ?? { credits: 0, requests: 0 };
    entry.credits += credits;
    entry.requests += requests;
    groups.set(group, entry);
  }
  return Array.from(groups, ([group, entry]) => ({ group, ...entry })).sort(
    (a, b) => b.credits - a.credits
  );
}

function Row({ title, value }: { title: string; value: string }) {
  return (
    <SettingItemTab title={title} layout="compact">
      <span className="font-medium text-sm tabular-nums">{value}</span>
    </SettingItemTab>
  );
}

/**
 * The meeting payer's remaining AI credits and what this meeting has used,
 * for hosts and room admins. Personal balances of other people never reach
 * the client; the server sends only a placeholder for them.
 */
export function MeetingAiUsageSection({ meetingId }: { meetingId: string }) {
  const t = useTranslations('meet.ai_usage');
  const format = useFormatter();
  const usage = useQuery({
    queryKey: meetAiUsageKey(meetingId),
    queryFn: () => readMeetAiUsage(meetingId),
    retry: false,
    staleTime: 30_000,
  });
  const credits = (value: number) =>
    format.number(value, { maximumFractionDigits: 2 });

  if (usage.isPending)
    return (
      <SettingsSection title={t('title')}>
        <LoadingRegion srLabel={t('loading')}>
          <Skeleton aria-hidden="true" className="h-24 w-full" />
        </LoadingRegion>
      </SettingsSection>
    );

  if (usage.isError)
    return (
      <SettingsSection title={t('title')}>
        <SettingsSectionMessage
          tone="error"
          role="alert"
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => void usage.refetch()}
            >
              {t('retry')}
            </Button>
          }
        >
          {t('load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );

  if (usage.data.status === 'credit_source_revoked')
    return (
      <SettingsSection title={t('title')}>
        <SettingsSectionMessage tone="error">
          {t('source_revoked')}
        </SettingsSectionMessage>
      </SettingsSection>
    );

  const { payer, balance, meeting }: Usage = usage.data;
  const payerName =
    payer.sourceKind === 'workspace_key'
      ? t('payer_workspace_key')
      : payer.personal && !payer.workspaceName
        ? t('payer_personal')
        : (payer.workspaceName ?? t('payer_unknown'));
  const remaining =
    balance.kind === 'credits'
      ? t('credits', { amount: credits(balance.remaining) })
      : t(`balance_${balance.kind}`);
  return (
    <SettingsSection title={t('title')}>
      <Row title={t('paid_by')} value={payerName} />
      <Row title={t('remaining')} value={remaining} />
      {balance.kind === 'credits' && (
        <>
          <Row
            title={t('included')}
            value={t('used_of', {
              used: credits(balance.included.used),
              total: credits(balance.included.allocated),
            })}
          />
          {balance.purchased.granted > 0 && (
            <Row
              title={t('purchased')}
              value={t('credits', {
                amount: credits(balance.purchased.remaining),
              })}
            />
          )}
        </>
      )}
      {meeting && (
        <>
          <Row
            title={t('meeting_used')}
            value={t('meeting_used_value', {
              amount: credits(meeting.credits),
              requests: meeting.requests,
            })}
          />
          {groupMeetAiUsage(meeting.byFeature).map(
            ({ group, credits: spent }) => (
              <Row
                key={group}
                title={t(`feature_${group}`)}
                value={t('credits', { amount: credits(spent) })}
              />
            )
          )}
          {meeting.truncated && (
            <SettingsSectionMessage>{t('truncated')}</SettingsSectionMessage>
          )}
        </>
      )}
    </SettingsSection>
  );
}
