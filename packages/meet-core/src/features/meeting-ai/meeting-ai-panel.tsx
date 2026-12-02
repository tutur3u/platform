'use client';

import { Captions, Loader2, TriangleAlert } from '@tuturuuu/icons';
import type { MeetAiSession } from '@tuturuuu/internal-api';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { TTR_URL } from '../../constants/common';
import { useRoomMiraConsent } from '../call/components/use-room-mira';
import { useMiraEnableOpener } from '../live-assistant/mira-enable-request';
import { showModelFallbackNotice } from '../meeting-ai-settings/model-fallback';
import { CallPanelHeader } from '../call/tools/tool-ui';
import { roomMiraFailureContext, showMeetingAiFailure } from './failure-toast';
import { MeetingAiPanelOptions } from './meeting-ai-panel-options';
import { MeetingAiStatusBar } from './meeting-ai-status-bar';
import { meetingAiStatus } from './meeting-ai-status';
import { MeetingAiStatusPill } from './meeting-ai-status-pill';
import { MeetingAiTabs } from './meeting-ai-tabs';
import { meetingAiRequestFailure } from './request-failure';
import { readSelfRoom } from './self-room';
import type { useMeetingAi } from './use-meeting-ai';
import { useTranscriptConsent } from './use-transcript-consent';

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
  const run = (work: () => Promise<unknown>) =>
    void work()
      .then((response) =>
        showModelFallbackNotice(response, settingsT('fallback_used'))
      )
      .catch((error: unknown) => showMeetingAiFailure(t, error, roomMira));
  const enableAndStart = () =>
    openEnable?.({
      meetingId: ai.meetingId,
      reason: 'room',
      // The dialog names its own failure; a refused start keeps its reason.
      onEnabled: () =>
        start().catch((error: unknown) => {
          // The dialog has turned Mira on, so the refusal is not about it.
          showMeetingAiFailure(
            t,
            error,
            roomMira ? { ...roomMira, on: true } : undefined
          );
          throw error;
        }),
    });
  const runStart = () =>
    void start().catch((error: unknown) => {
      if (
        canEnableMira &&
        meetingAiRequestFailure(error).key === 'failure_mira_consent'
      ) {
        enableAndStart();
        return;
      }
      showMeetingAiFailure(t, error, roomMira);
    });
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
    const response = await ai.finish(sessionId);
    if (inCall) void refresh();
    return response;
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
        onStart={() => (startNeedsMira ? enableAndStart() : runStart())}
        // Hosts see it only where Start can turn Mira on; readers learn to
        // ask the host.
        miraOffForRoom={
          perSpeaker &&
          !!roomMira &&
          !roomMira.on &&
          (canManage ? startNeedsMira : true)
        }
        onFinish={(sessionId) => run(() => finish(sessionId))}
        onRetryNotes={(sessionId) => run(() => ai.finish(sessionId))}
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
