'use client';

import { Loader2, Sparkles } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type RefObject, useId, useState } from 'react';
import { MiraWorkspaceTerms } from './mira-workspace-terms';
import { MeetAiRefusalState } from '../meet-ai-refusal/meet-ai-refusal-state';
import { MiraAboutLink } from '../call/components/mira-about-link';
import { RoomMiraRoomNotice } from '../call/components/room-mira-room-notice';
import { meetingAiRequestFailure } from '../meeting-ai/request-failure';
import {
  type MiraEnableStep,
  MiraEnableStepError,
  miraEnableFailedStep,
  useMiraEnableFlow,
} from './use-mira-enable-flow';

/** The message for the step the enable action failed in. */
function failureKey(step: MiraEnableStep, workspaceDone: boolean) {
  switch (step) {
    case 'account':
      return 'enable_account_failed';
    case 'self':
      return 'enable_self_failed';
    default:
      return workspaceDone ? 'enable_partial_failed' : 'enable_failed';
  }
}

/**
 * Why the transcript did not start. A missing Allow replaces the generic
 * line, since trying again alone cannot clear it; other known reasons follow
 * it.
 */
function StartFailure({ error }: { error: unknown }) {
  const ai = useTranslations('meet.ai');
  const { key } = meetingAiRequestFailure(
    error instanceof MiraEnableStepError ? error.cause : error
  );
  if (key === 'failure_transcript_consent')
    return <p>{ai('enable_start_waiting')}</p>;
  // Mira is on by now; a Mira refusal here is about this person's choice.
  const reason = key === 'failure_mira_consent' ? 'failure_mira_self' : key;
  return (
    <>
      <p>{ai('enable_start_failed')}</p>
      {reason && <p>{ai(reason)}</p>}
    </>
  );
}

/**
 * The steps still missing to turn Mira on, with one action for all of
 * them. The 18+ declaration is a real attestation: its box starts unticked
 * and the action stays disabled until it is ticked.
 */
export function MiraEnableDialogContent({
  wsId,
  meetingId,
  canManage,
  workspaceBlocked,
  onEnabled,
  forSelf = false,
  onSelfNeeded,
  onDecline,
  onDone,
  busyRef,
}: {
  wsId: string;
  meetingId: string;
  canManage: boolean;
  workspaceBlocked: boolean;
  onEnabled?: () => Promise<unknown>;
  /** The confirm also turns the host's own Mira on before `onEnabled`. */
  forSelf?: boolean;
  /** Hands the host's own choice to the Mira control (tick-box flow). */
  onSelfNeeded?: () => void;
  onDecline: () => void;
  onDone: () => void;
  /** Mirrors the running action so the host ignores closes meanwhile. */
  busyRef?: RefObject<boolean>;
}) {
  const t = useTranslations('meet.mira_adults');
  const ai = useTranslations('meet.ai');
  const consent = useTranslations('meet.mira_consent');
  const adultsId = useId();
  const [adults, setAdults] = useState(false);
  const {
    plan,
    workspaceDone,
    enable,
    failed,
    retry,
    availabilityRefusal,
    noticeMode,
  } = useMiraEnableFlow({
    wsId,
    meetingId,
    canManage,
    workspaceBlocked,
    continues: forSelf && !!onEnabled,
  });
  if (busyRef) busyRef.current = enable.isPending;
  if (availabilityRefusal?.code === 'room_mira_disabled')
    return (
      <LocalizedDialogContent
        className="sm:max-w-md"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{ai('enable_title')}</DialogTitle>
        </DialogHeader>
        <MeetAiRefusalState refusal={availabilityRefusal} />
        <DialogFooter>
          <Button type="button" onClick={onDecline}>
            {t('got_it')}
          </Button>
        </DialogFooter>
      </LocalizedDialogContent>
    );
  if (!plan && failed)
    return (
      <LocalizedDialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{ai('enable_title')}</DialogTitle>
          <DialogDescription>{t('load_failed')}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onDecline}>
            {ai('enable_later')}
          </Button>
          <Button type="button" onClick={retry}>
            {t('retry')}
          </Button>
        </DialogFooter>
      </LocalizedDialogContent>
    );
  if (!plan)
    return (
      <LocalizedDialogContent
        className="sm:max-w-md"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{ai('enable_title')}</DialogTitle>
        </DialogHeader>
        <div role="status" aria-label={ai('loading')} className="space-y-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </LocalizedDialogContent>
    );
  if (plan.ownerNeeded || (!plan.workspace && !plan.room))
    return (
      <LocalizedDialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('owner_needed_title')}</DialogTitle>
          <DialogDescription>
            {plan.ownerNeeded ? t('owner_needed') : ai('enable_host_needed')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" onClick={onDecline}>
            {t('got_it')}
          </Button>
        </DialogFooter>
      </LocalizedDialogContent>
    );
  const attest = plan.workspace && !workspaceDone;
  const primary = onEnabled
    ? ai('enable_confirm')
    : plan.workspace && plan.room
      ? t('allow_and_enable')
      : plan.workspace
        ? t('allow')
        : consent('host_turn_on');
  const busy = enable.isPending;
  const hold = (event: Event) => {
    if (busy) event.preventDefault();
  };
  return (
    <LocalizedDialogContent
      className="sm:max-w-md"
      showCloseButton={!busy}
      onEscapeKeyDown={hold}
      onInteractOutside={hold}
    >
      {/* Phones center the title; the inset keeps it clear of the close button. */}
      <DialogHeader className="max-sm:px-6">
        <DialogTitle className="flex items-center max-sm:justify-center">
          <Sparkles aria-hidden className="me-2 size-4" />
          {plan.workspace ? t('consent_title') : ai('enable_title')}
        </DialogTitle>
        <DialogDescription>
          {plan.workspace ? t('consent_description') : ai('enable_description')}
        </DialogDescription>
      </DialogHeader>
      <MiraWorkspaceTerms terms={plan.workspace} />
      {plan.workspace && (
        <div className="grid gap-2">
          <div className="relative flex min-h-11 items-start gap-3 rounded-lg border p-3">
            <Checkbox
              id={adultsId}
              className="mt-0.5"
              checked={adults || workspaceDone}
              disabled={busy || workspaceDone}
              onCheckedChange={(next) => setAdults(next === true)}
            />
            <Label
              htmlFor={adultsId}
              className="cursor-pointer after:absolute after:inset-0"
            >
              <span className="font-normal text-sm leading-snug">
                {t('toggle')}
              </span>
            </Label>
          </div>
          <p className="text-muted-foreground text-xs">{t('responsibility')}</p>
          {plan.role && plan.role !== 'owner' && (
            <p className="font-medium text-xs" data-testid="mira-acting-as">
              {t(`acting_as.${plan.role}`)}
            </p>
          )}
        </div>
      )}
      {plan.room && (
        <div className="space-y-2 text-muted-foreground text-sm">
          {plan.account && <p>{consent('account_statement')}</p>}
          <p>
            {consent('host_adults')}. {consent('host_terms_v2')}
          </p>
          {plan.self && (
            <div className="space-y-1">
              <p className="text-foreground">{ai('enable_self_note')}</p>
              {/* The host's own on is hashed over this notice and the About
                  Mira lines, so both are in the same control. */}
              <div className="flex items-start justify-between gap-2">
                <RoomMiraRoomNotice />
                <MiraAboutLink mode={noticeMode} />
              </div>
            </div>
          )}
        </div>
      )}
      {enable.isError && (
        <div className="space-y-1 text-destructive text-sm" role="alert">
          {miraEnableFailedStep(enable.error) === 'start' ? (
            <StartFailure error={enable.error} />
          ) : (
            <p>
              {ai(
                failureKey(miraEnableFailedStep(enable.error), workspaceDone)
              )}
            </p>
          )}
        </div>
      )}
      <DialogFooter className="gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onDecline}
        >
          {plan.workspace ? t('decline') : ai('enable_later')}
        </Button>
        <Button
          type="button"
          disabled={busy || (attest && !adults)}
          onClick={() =>
            enable.mutate(onEnabled, {
              onSuccess: (outcome) => {
                if (outcome === 'account_statement_required') return;
                if (plan.workspace) toast.success(t('allowed'));
                onDone();
                if (outcome === 'self_handoff') onSelfNeeded?.();
              },
            })
          }
        >
          {busy && (
            <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
          )}
          {primary}
        </Button>
      </DialogFooter>
    </LocalizedDialogContent>
  );
}
