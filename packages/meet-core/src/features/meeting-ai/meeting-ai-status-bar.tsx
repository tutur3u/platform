'use client';

import {
  CircleAlert,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Square,
} from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { MeetingAiStatus } from './meeting-ai-status';
import { MeetingAiUnavailable } from './meeting-ai-unavailable';

type CreditFailure =
  | 'credits_exhausted'
  | 'credits_daily_limit'
  | 'credits_model_not_on_plan'
  | 'credits_unavailable';

/**
 * What the transcript is doing and the host's one next action. A failure is
 * an alert with its own recovery step instead of a status line.
 */
export function MeetingAiStatusBar({
  status,
  canManage,
  wsId,
  inCall,
  busy,
  creditFailure,
  billingHref,
  onStart,
  onFinish,
  onRetryNotes,
  onReload,
  reloading,
  miraOffForRoom = false,
  failureReason,
  retirementTimedOut = false,
  block = false,
}: {
  status: MeetingAiStatus;
  canManage: boolean;
  wsId?: string;
  inCall: boolean;
  busy: boolean;
  creditFailure: string | null;
  /** The payer workspace's billing page, for a plan that lacks transcription. */
  billingHref?: string;
  onStart: () => void;
  onFinish: (sessionId: string) => void;
  onRetryNotes: (sessionId: string) => void;
  onReload: () => void;
  reloading: boolean;
  /** Mira is off for the room, so Start first asks to turn it on. */
  miraOffForRoom?: boolean;
  /** A known consent reason for a failed run, named instead of a generic one. */
  failureReason?: 'failure_mira_self' | 'failure_transcript_consent';
  retirementTimedOut?: boolean;
  /** Stretches the action across a narrow side panel. */
  block?: boolean;
}) {
  const t = useTranslations('meet.ai');
  if (status.kind === 'loading')
    return (
      <div role="status" aria-label={t('loading')} className="space-y-2">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3 w-2/3" />
      </div>
    );
  if (status.kind === 'blocked')
    return (
      <MeetingAiUnavailable
        block={status.block}
        wsId={wsId}
        onRetry={onReload}
        retrying={reloading}
      />
    );
  const session = 'session' in status ? status.session : null;
  const running =
    status.kind === 'live' ||
    status.kind === 'paused' ||
    status.kind === 'detached' ||
    (status.kind === 'failed' && !!session && !session.ended_at);
  const width = block ? 'shrink-0' : 'self-start';
  let action = null;
  if (canManage && running && session)
    action = (
      <Button
        type="button"
        variant="secondary"
        size={block ? 'sm' : 'default'}
        className={width}
        disabled={busy}
        onClick={() => onFinish(session.id)}
      >
        <Square aria-hidden className="size-4" />
        {t('finish')}
      </Button>
    );
  else if (canManage && status.kind === 'starting')
    action = (
      <Button
        type="button"
        size={block ? 'sm' : 'default'}
        className={width}
        disabled
      >
        <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
        {t('status_starting_title')}
      </Button>
    );
  else if (
    canManage &&
    !retirementTimedOut &&
    inCall &&
    (status.kind === 'idle' ||
      status.kind === 'ready' ||
      status.kind === 'failed')
  )
    action = (
      <Button
        type="button"
        size={block ? 'sm' : 'default'}
        className={width}
        disabled={busy}
        onClick={onStart}
      >
        <Play aria-hidden className="size-4" />
        {status.kind === 'idle'
          ? t(block ? 'start_short' : 'start')
          : t('start_again')}
      </Button>
    );

  if (status.kind === 'failed') {
    const credits = creditFailure as CreditFailure | null;
    const billing =
      credits === 'credits_model_not_on_plan' && billingHref
        ? billingHref
        : null;
    const retry =
      !credits && canManage && status.retryable && session ? session : null;
    return (
      <div className="grid gap-3">
        <Alert variant="destructive">
          <CircleAlert aria-hidden className="size-4" />
          <AlertTitle className="font-semibold text-sm leading-snug">
            {credits ? t('credits_stopped') : t('status_failed_title')}
          </AlertTitle>
          {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
          <AlertDescription className="text-muted-foreground">
            <p>
              {credits ? t(credits) : t(failureReason ?? 'failure_unavailable')}
            </p>
            {billing && (
              <Button
                asChild
                size="sm"
                variant="outline"
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="mt-3 h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"
              >
                <a href={billing} target="_blank" rel="noreferrer">
                  {t('credits_billing')}
                  <ExternalLink aria-hidden className="size-3.5" />
                </a>
              </Button>
            )}
            {retry && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="mt-3 h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"
                disabled={busy}
                onClick={() => onRetryNotes(retry.id)}
              >
                <RefreshCw aria-hidden className="size-4" />
                {t('retry_notes')}
              </Button>
            )}
          </AlertDescription>
        </Alert>
        {action}
      </div>
    );
  }

  const retirementMessage = canManage && retirementTimedOut;
  // In the call with nobody left to ask, the room is still waiting for a
  // disconnected device's audio to close.
  const closingAudio =
    status.kind === 'paused' && status.pending === 0 && inCall;
  const copy = {
    idle: [
      t(
        retirementMessage
          ? 'status_retirement_timeout_title'
          : 'status_idle_title'
      ),
      retirementMessage
        ? t('status_retirement_timeout')
        : miraOffForRoom
          ? t(
              canManage ? 'status_idle_mira_off' : 'status_idle_reader_mira_off'
            )
          : t(canManage ? 'status_idle' : 'status_idle_reader'),
    ],
    starting: [t('status_starting_title'), t('status_starting')],
    live: [t('capturing'), t('status_live')],
    paused: [
      t(
        retirementMessage
          ? 'status_retirement_timeout_title'
          : closingAudio
            ? 'status_paused_audio_title'
            : 'status_paused_title'
      ),
      retirementMessage
        ? t('status_retirement_timeout')
        : closingAudio
          ? t('status_paused_audio')
          : status.kind === 'paused'
            ? t('status_paused', { count: status.pending })
            : '',
    ],
    detached: [t('status_detached_title'), t('status_detached')],
    processing: [t('status_processing_title'), t('status_processing')],
    ready: [t('status_ready_title'), t('review_notice')],
  }[status.kind];
  if (block)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2">
        <div className="min-w-0 flex-1 basis-40" role="status">
          <p className="truncate font-medium text-sm">{copy[0]}</p>
          <p
            className={cn(
              'text-muted-foreground text-xs',
              // Consent-pending copy is never cut off.
              status.kind !== 'paused' && 'line-clamp-2'
            )}
          >
            {copy[1]}
            {status.kind === 'paused' && status.declined > 0
              ? ` ${t('status_declined', { count: status.declined })}`
              : ''}
          </p>
        </div>
        {action}
      </div>
    );
  return (
    <div className={cn('grid gap-3', 'sm:flex sm:items-start')}>
      <div className="min-w-0 flex-1 space-y-0.5" role="status">
        <p className="font-medium text-sm">{copy[0]}</p>
        <p className="text-muted-foreground text-xs">{copy[1]}</p>
        {status.kind === 'paused' && status.declined > 0 && (
          <p className="text-muted-foreground text-xs">
            {t('status_declined', { count: status.declined })}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}
