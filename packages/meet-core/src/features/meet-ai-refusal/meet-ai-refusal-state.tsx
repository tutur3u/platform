'use client';

import { CircleAlert, Coins, Info, KeyRound, ShieldOff } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { useTranslations } from 'next-intl';
import { MiraWorkspaceOff } from '../live-assistant/mira-workspace-off';
import { RefusalAction, type RefusalHandlers } from './refusal-actions';
import { refusalPresentation } from './refusal-copy';
import { RefusalRetryButton } from './refusal-retry-button';
import type { MeetAiRefusal } from './refusal-types';

export type MeetAiRefusalStateProps = RefusalHandlers & {
  refusal: MeetAiRefusal;
  meetingId?: string;
  /** Host workspace; resolves the owner when a refusal does not say. */
  wsId?: string;
  /** Seconds before a rate-limited retry unlocks. */
  cooldownSeconds?: number;
  /** An absolute retry deadline shared with the caller's submit action. */
  cooldownDeadline?: number;
  retrying?: boolean;
  /** `freshRequestId`: the server marked a new request id as safe. */
  onRetry?: (options: { freshRequestId: boolean }) => void;
  /** Repeats the refused request once Mira is turned on in place. */
  onFixed?: () => void;
};

const variants = {
  out_of_credits: 'warning',
  owner_must_enable: 'info',
  terms_required: 'info',
  operator_disabled: 'default',
  temporary_error_retry: 'destructive',
  rate_limited: 'warning',
  daily_credit_limit: 'warning',
  model_not_on_plan: 'info',
  model_unavailable: 'destructive',
  room_budget_reached: 'warning',
  mira_attendee_limit_reached: 'warning',
  provider_not_configured: 'warning',
} as const;

/**
 * One state for every refused Meet AI request (Private Assistant, room
 * @mira, transcript and notes, AI activities): a specific line, plus the
 * one action this viewer can take.
 */
export function MeetAiRefusalState({
  refusal,
  meetingId,
  wsId,
  cooldownSeconds,
  cooldownDeadline,
  retrying,
  onRetry,
  onFixed,
  ...handlers
}: MeetAiRefusalStateProps) {
  const t = useTranslations('meet.ai_refusal');
  const { code } = refusal;
  const variant =
    code in variants ? variants[code as keyof typeof variants] : 'default';
  const Icon =
    code === 'out_of_credits' || code === 'daily_credit_limit'
      ? Coins
      : code === 'provider_not_configured'
        ? KeyRound
        : code === 'operator_disabled'
          ? ShieldOff
          : variant === 'destructive'
            ? CircleAlert
            : Info;
  const ownerUnknown =
    (code === 'terms_required' || code === 'owner_must_enable') &&
    refusal.viewerIsOwner === undefined;
  const { key, action } = refusalPresentation(refusal, {
    canSwitchSource: !!handlers.onSwitchSource,
  });
  const resolvedOnFixed =
    onFixed ?? (onRetry ? () => onRetry({ freshRequestId: true }) : undefined);
  return (
    <Alert variant={variant} data-refusal={code}>
      <Icon aria-hidden className="size-4" />
      <AlertDescription>
        {ownerUnknown ? (
          <MiraWorkspaceOff
            wsId={wsId}
            meetingId={meetingId}
            onFixed={resolvedOnFixed}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1">{t(key)}</p>
            {action === 'retry' ? (
              onRetry ? (
                <RefusalRetryButton
                  cooldownSeconds={
                    code === 'rate_limited' ? (cooldownSeconds ?? 10) : 0
                  }
                  cooldownDeadline={
                    code === 'rate_limited' ? cooldownDeadline : undefined
                  }
                  retrying={retrying}
                  onRetry={() =>
                    onRetry({
                      freshRequestId: refusal.retryWithNewRequestId === true,
                    })
                  }
                />
              ) : null
            ) : action ? (
              <RefusalAction
                action={action}
                refusal={refusal}
                meetingId={meetingId}
                handlers={handlers}
                onFixed={resolvedOnFixed}
              />
            ) : null}
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}
