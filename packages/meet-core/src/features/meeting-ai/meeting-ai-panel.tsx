'use client';

import { Captions, Loader2, TriangleAlert } from '@tuturuuu/icons';
import type { MeetAiSession } from '@tuturuuu/internal-api';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { TTR_URL } from '../../constants/common';
import { useRoomMiraConsent } from '../call/components/use-room-mira';
import { useMiraEnableOpener } from '../live-assistant/mira-enable-request';
import { showModelFallbackNotice } from '../meeting-ai-settings/model-fallback';
import { CallPanelHeader } from '../call/tools/tool-ui';
import { useMiraControlOpener } from '../call/components/mira-control-request';
import {
  miraConsentKey,
  roomMiraFailureContext,
  showMeetingAiFailure,
} from './failure-toast';
import { MeetingAiPanelOptions } from './meeting-ai-panel-options';
import { MeetingAiStatusBar } from './meeting-ai-status-bar';
import { meetingAiStatus } from './meeting-ai-status';
import { MeetingAiStatusPill } from './meeting-ai-status-pill';
import { MeetingAiTabs } from './meeting-ai-tabs';
import { meetingAiRequestFailure } from './request-failure';
import { readSelfRoom } from './self-room';
import type { useMeetingAi } from './use-meeting-ai';
import { useTranscriptConsent } from './use-transcript-consent';

/** How long a Start or notes retry waits for the person's own Mira choice. */
const PENDING_MIRA_MS = 2 * 60_000;

/**
 * Transcript and notes for one meeting: a header with the status chip and a
 * details popover (settings rows and the consent notice), one status row with
 * the host's single next action (or an alert with its recovery step), and the
 * transcript and notes tabs. In a call, starting records the host's own
 * Allow; capture waits for everyone else's. While Mira is off for the room,
 * Start opens one dialog that turns it on and starts.
 */
export function MeetingAiPanel({
  ai,
  inCall = false,
  onClose,
  settings,
}: {
  ai: ReturnType<typeof useMeetingAi>;
  inCall?: boolean;
  /**
   * Renders the panel as a call side panel: a header with the status pill
   * and close, a scrolling body and a pinned footer. Without it the panel is
   * a card on a page.
   */
  onClose?: () => void;
  /** Settings rows shown above the consent footer. */
  settings?: ReactNode;
}) {
  const t = useTranslations('meet.ai');
  const settingsT = useTranslations('meet.ai_settings');
  const callT = useTranslations('meet.call');
  const { consent, choose, ensureAllowed, refresh } = useTranscriptConsent(
    ai.meetingId,
    inCall
  );
  const room = readSelfRoom(consent);
  // One opt-out never pauses the others in a per-speaker meeting, so the
  // room-wide fence does not describe it.
  const perSpeaker = inCall && room.mode === 'self';
  // The room's session and capture mode change with a start or a stop.
  // A Mira on given under the other notice is confirmed in the Mira notice
  // first; the room would refuse the host's Allow until then.
  const mira = useRoomMiraConsent(ai.meetingId, inCall);
  const openEnable = useMiraEnableOpener();
  const roomMira = roomMiraFailureContext(mira.data);
  // Mira is off for the room and this person may turn it on here.
  const canEnableMira =
    inCall && !!openEnable && !!roomMira && !roomMira.on && roomMira.canTurnOn;
  // Only a per-speaker session needs room Mira on before it starts; a
  // room-capture start runs as is and asks only if the server refuses it.
  const startNeedsMira = canEnableMira && perSpeaker;
  // Room Mira is on but this person's own Mira is off or under another
  // notice: the room refuses their Allow and their words in notes, so the
  // action waits for them to turn it on in the Mira control, which shows
  // the notice it records the choice under.
  const openMiraControl = useMiraControlOpener(ai.meetingId);
  const ownMiraOff =
    inCall && !perSpeaker && miraConsentKey(roomMira) === 'failure_mira_self';
  const [failureReason, setFailureReason] = useState<
    'failure_mira_self' | 'failure_transcript_consent' | null
  >(null);
  const pending = useRef<{
    meetingId: string;
    sessionId?: string;
    at: number;
  } | null>(null);
  const askOwnMira = (sessionId?: string) => {
    if (!openMiraControl) return false;
    pending.current = { meetingId: ai.meetingId, sessionId, at: Date.now() };
    openMiraControl();
    return true;
  };
  const fail = (error: unknown) => {
    const { key } = meetingAiRequestFailure(error);
    // Only a refusal of the caller's own Mira names it; a transcript source
    // refusal may be about anyone.
    setFailureReason(
      key === 'failure_transcript_consent'
        ? key
        : key === 'failure_mira_consent' &&
            miraConsentKey(roomMira) === 'failure_mira_self'
          ? 'failure_mira_self'
          : null
    );
    showMeetingAiFailure(t, error, roomMira);
  };
  const run = (work: () => Promise<unknown>) =>
    void work()
      .then((response) =>
        showModelFallbackNotice(response, settingsT('fallback_used'))
      )
      .catch(fail);
  const enableAndStart = () =>
    openEnable?.({
      meetingId: ai.meetingId,
      reason: 'room',
      // The start needs the host's own Mira on, so the confirm turns it on
      // in the account flow. The tick-box flow asks for it in the Mira
      // control, and the start resumes once the box is ticked.
      forSelf: true,
      onSelfNeeded: () => {
        if (!askOwnMira()) runStart();
      },
      // The dialog names its own failure; a refused start keeps its reason.
      onEnabled: () =>
        start().catch((error: unknown) => {
          // The dialog has turned Mira on, so the refusal is not about it.
          const context = roomMira ? { ...roomMira, on: true } : undefined;
          showMeetingAiFailure(t, error, context);
          // Turning room Mira on leaves the host's own choice to them.
          if (
            meetingAiRequestFailure(error).key === 'failure_mira_consent' &&
            miraConsentKey(context) === 'failure_mira_self'
          )
            askOwnMira();
          throw error;
        }),
    });
  const runStart = (): void =>
    void start().catch((error: unknown) => {
      const { key } = meetingAiRequestFailure(error);
      if (canEnableMira && key === 'failure_mira_consent') {
        enableAndStart();
        return;
      }
      fail(error);
      if (key === 'failure_mira_consent' && ownMiraOff) askOwnMira();
    });
  const onStart = () => {
    setFailureReason(null);
    if (startNeedsMira) return enableAndStart();
    if (ownMiraOff && askOwnMira()) return;
    runStart();
  };
  const retryNotes = (sessionId: string) => {
    setFailureReason(null);
    if (ownMiraOff && askOwnMira(sessionId)) return;
    run(() => ai.finish(sessionId));
  };
  const resume = useRef({ runStart, retryNotes });
  resume.current = { runStart, retryNotes };
  const selfOn = !!roomMira?.on && roomMira.selfOn === true;
  // A waiting action belongs to one meeting and resumes only once a read of
  // that meeting shows the person's own Mira on, never on another change.
  useEffect(() => {
    const waiting = pending.current;
    if (!waiting) return;
    if (waiting.meetingId !== ai.meetingId) {
      pending.current = null;
      return;
    }
    if (!selfOn) return;
    pending.current = null;
    // Only a choice made right after the request resumes it.
    if (Date.now() - waiting.at >= PENDING_MIRA_MS) return;
    if (waiting.sessionId) resume.current.retryNotes(waiting.sessionId);
    else resume.current.runStart();
  }, [ai.meetingId, selfOn, mira.data]);
  const data = ai.data;
  const status = meetingAiStatus({
    isLoading: ai.isLoading,
    error: ai.error,
    data,
    phase: ai.phase,
    capturing: ai.capturing || (perSpeaker && !!room.session),
    creditFailure: ai.creditFailure,
    consent: inCall && !perSpeaker ? consent : undefined,
  });
  const canManage = !!data?.canManage;
  const retirementTimedOut =
    inCall &&
    !perSpeaker &&
    consent?.available &&
    consent.fence.blockedReason === 'retirement_timeout';
  const active = data?.sessions.find(
    (session: MeetAiSession) => !session.ended_at
  );
  const miraStale =
    !!mira.data?.available &&
    mira.data.choice === 'on' &&
    !!mira.data.noticeStale;
  const start = async () => {
    if (inCall && !miraStale) await ensureAllowed();
    await ai.start();
    if (inCall) void refresh();
  };
  const finish = async (sessionId: string) => {
    try {
      return await ai.finish(sessionId);
    } finally {
      if (inCall) void refresh();
    }
  };
  const live = status.kind === 'live';
  const pill = <MeetingAiStatusPill status={status} />;
  const options =
    settings || inCall ? (
      <MeetingAiPanelOptions settings={settings} perSpeaker={perSpeaker} />
    ) : null;
  const body = (
    <>
      <MeetingAiStatusBar
        status={status}
        wsId={ai.wsId}
        canManage={canManage}
        retirementTimedOut={retirementTimedOut}
        inCall={inCall}
        busy={ai.busy || choose.isPending}
        creditFailure={ai.creditFailure}
        billingHref={`${TTR_URL}/${encodeURIComponent(ai.wsId)}/billing`}
        onStart={onStart}
        failureReason={failureReason ?? undefined}
        // Hosts see it only where Start can turn Mira on; readers learn to
        // ask the host.
        miraOffForRoom={
          perSpeaker &&
          !!roomMira &&
          !roomMira.on &&
          (canManage ? startNeedsMira : true)
        }
        onFinish={(sessionId) => run(() => finish(sessionId))}
        onRetryNotes={retryNotes}
        onReload={() => void ai.refetch()}
        reloading={ai.isFetching}
        block={!!onClose}
      />
      {ai.recovering && !ai.captureError ? (
        <Alert variant="info" role="status">
          <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
          <AlertDescription>
            {t('recovering', { count: ai.pendingChunks })}
          </AlertDescription>
        </Alert>
      ) : null}
      {ai.modelUnavailable ||
      (active && ai.captureError && !ai.creditFailure) ? (
        <Alert variant={ai.modelUnavailable ? 'destructive' : 'warning'}>
          <TriangleAlert aria-hidden className="size-4" />
          <AlertDescription>
            {t(ai.modelUnavailable ? 'failure_model_unavailable' : 'partial')}
            {active && !ai.modelUnavailable && (
              <Button
                className="mt-2 w-fit"
                size="sm"
                variant="outline"
                disabled={ai.isFetching || ai.retryBlocked}
                onClick={() => run(ai.retryTranscription)}
              >
                {t('retry_transcription')}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {data && status.kind !== 'blocked' ? (
        <MeetingAiTabs
          data={data}
          wsId={ai.wsId}
          meetingId={ai.meetingId}
          inCall={inCall}
          live={live}
          perSpeaker={perSpeaker}
          canManage={canManage}
          notesLanguage={ai.notesLanguage}
        />
      ) : null}
    </>
  );
  if (onClose)
    return (
      <section aria-label={t('title')} className="flex min-h-0 flex-1 flex-col">
        <CallPanelHeader
          icon={Captions}
          title={t('title')}
          closeLabel={callT('close_panel')}
          onClose={onClose}
          subtitle={pill}
          actions={options}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden p-3 sm:p-4">
          {body}
        </div>
      </section>
    );
  return (
    <section className="flex min-h-0 flex-col gap-3 rounded-lg border bg-card p-4">
      <header className="flex items-center gap-3">
        <h2 className="min-w-0 flex-1 truncate font-semibold">{t('title')}</h2>
        {pill}
        {options}
      </header>
      {body}
    </section>
  );
}
