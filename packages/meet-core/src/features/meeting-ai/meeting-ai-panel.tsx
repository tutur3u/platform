'use client';

import { Captions, Loader2, TriangleAlert } from '@tuturuuu/icons';
import type { MeetAiSession } from '@tuturuuu/internal-api';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { TTR_URL } from '../../constants/common';
import { useRoomMiraConsent } from '../call/components/use-room-mira';
import { CallPanelHeader } from '../call/tools/tool-ui';
import { roomMiraFailureContext, showMeetingAiFailure } from './failure-toast';
import { MeetingAiStatusBar } from './meeting-ai-status-bar';
import { meetingAiStatus } from './meeting-ai-status';
import { MeetingAiStatusPill } from './meeting-ai-status-pill';
import { MeetingAiTabs } from './meeting-ai-tabs';
import { readSelfRoom } from './self-room';
import type { useMeetingAi } from './use-meeting-ai';
import { useTranscriptConsent } from './use-transcript-consent';

/**
 * Transcript and notes for one meeting: a status pill, one status line with
 * the host's next action (or an alert with its recovery step), and the live
 * transcript, notes and summary. Settings and the consent notice sit in a
 * quiet footer. In a call, starting records the host's own Allow; capture
 * waits for everyone else's.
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
  const run = (work: () => Promise<unknown>) =>
    void work().catch((error: unknown) =>
      showMeetingAiFailure(t, error, roomMiraFailureContext(mira.data))
    );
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
    await ai.finish(sessionId);
    if (inCall) void refresh();
  };
  const live = status.kind === 'live';
  const pill = <MeetingAiStatusPill status={status} />;
  const footer =
    inCall && status.kind !== 'blocked' && status.kind !== 'loading';
  const body = (
    <>
      <MeetingAiStatusBar
        status={status}
        wsId={ai.wsId}
        canManage={canManage}
        inCall={inCall}
        busy={ai.busy || choose.isPending}
        creditFailure={ai.creditFailure}
        billingHref={`${TTR_URL}/${encodeURIComponent(ai.wsId)}/billing`}
        onStart={() => run(start)}
        onFinish={(sessionId) => run(() => finish(sessionId))}
        onRetryNotes={(sessionId) => run(() => ai.finish(sessionId))}
        onReload={() => void ai.refetch()}
        reloading={ai.isFetching}
        block={!!onClose}
      />
      {ai.recovering ? (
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
  // Settings rows keep the footer's quiet size so the tabs keep the room.
  const end = (settings || footer) && (
    <div className="grid gap-3 [&_p]:text-xs">
      {settings}
      {footer ? (
        <div
          data-testid="meeting-ai-consent"
          className="space-y-1 text-muted-foreground text-xs leading-relaxed"
        >
          {perSpeaker && <p>{t('self_body')}</p>}
          <p>{t(perSpeaker ? 'self_notice' : 'notice')}</p>
        </div>
      ) : null}
    </div>
  );
  if (onClose)
    return (
      <section aria-label={t('title')} className="flex min-h-0 flex-1 flex-col">
        <CallPanelHeader
          icon={Captions}
          title={t('title')}
          closeLabel={callT('close_panel')}
          onClose={onClose}
          actions={pill}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden p-4">
          {body}
        </div>
        {end ? <footer className="border-t px-4 py-3">{end}</footer> : null}
      </section>
    );
  return (
    <section className="flex min-h-0 flex-col gap-3 rounded-lg border bg-card p-4">
      <header className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{t('title')}</h2>
        {pill}
      </header>
      {body}
      {end ? <footer className="border-t pt-3">{end}</footer> : null}
    </section>
  );
}
