'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { canStartClassTimer } from '../components/class-timer';
import { useClassTimerRemaining } from '../components/class-timer-clock';
import type { JoinQrPatch } from '../components/join-qr-pin-menu';
import type { StageJoinQrState } from '../hooks/use-stage-join-qr';
import type { CallState } from '../lib/call-state';
import type { StageOverlayEntry } from './stage-overlay-slot';
import { StagePinnedQr } from './stage-pinned-qr';
import { StageTimerPill } from './stage-timer-pill';
import { StageTimesUp } from './stage-times-up';

/**
 * What the room shows everyone over the stage: the room timer at the top
 * center while one runs, then one Time's up notice that each person closes
 * for themselves (a new timer shows it again), and the join QR where a
 * manager pinned it.
 */
export function useCallStageOverlayEntries({
  meetingId,
  state,
  qr,
  onSettings,
}: {
  meetingId: string;
  state: CallState;
  qr: StageJoinQrState;
  /** Present for hosts and co-hosts in a room that keeps the pinned QR. */
  onSettings?: (patch: JoinQrPatch) => void;
}): StageOverlayEntry[] {
  const t = useTranslations('meet.call');
  const timer = state.classTimerEnabled ? state.classTimer : null;
  const { ended } = useClassTimerRemaining(timer, state.classTimerClockSkew);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const entries: StageOverlayEntry[] = [];
  if (timer && ended && dismissedId !== timer.id)
    entries.push({
      id: 'timer',
      placement: 'top-center',
      label: t('class_timer'),
      node: (
        <StageTimesUp
          key={timer.id}
          meetingId={meetingId}
          timer={timer}
          controls={{
            canExtend: canStartClassTimer(state),
            canEnd: state.classTimerEnabled && state.classRole === 'host',
          }}
          onDismiss={() => setDismissedId(timer.id)}
        />
      ),
    });
  else if (timer && !ended)
    entries.push({
      id: 'timer',
      placement: 'top-center',
      label: t('class_timer'),
      node: (
        <StageTimerPill
          timer={timer}
          clockSkew={state.classTimerClockSkew}
          hostMeetingId={state.classRole === 'host' ? meetingId : undefined}
        />
      ),
    });
  if (qr.pinned && qr.origin)
    entries.push({
      id: 'join-qr',
      placement: qr.placement,
      label: t('join_qr.pinned_title'),
      node: (
        <StagePinnedQr
          meetingId={meetingId}
          origin={qr.origin}
          settings={state.settings}
          clockSkew={state.settingsClockSkew}
          onSettings={onSettings}
        />
      ),
    });
  return entries;
}
