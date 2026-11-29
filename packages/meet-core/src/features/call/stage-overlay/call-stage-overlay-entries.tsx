'use client';

import { useTranslations } from 'next-intl';
import type { JoinQrPatch } from '../components/join-qr-controls';
import type { StageJoinQrState } from '../hooks/use-stage-join-qr';
import type { CallState } from '../lib/call-state';
import type { StageOverlayEntry } from './stage-overlay-slot';
import { StagePinnedQr } from './stage-pinned-qr';
import { StageTimerPill } from './stage-timer-pill';

/**
 * What the room shows everyone over the stage: the room timer at the top
 * center while one is set, and the join QR where a manager pinned it.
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
  const entries: StageOverlayEntry[] = [];
  if (timer)
    entries.push({
      id: 'timer',
      placement: 'top-center',
      label: t('class_timer'),
      node: (
        <StageTimerPill timer={timer} clockSkew={state.classTimerClockSkew} />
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
