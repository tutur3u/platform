'use client';

import { useSyncExternalStore } from 'react';
import type { CallState } from '../lib/call-state';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import { useJoinQrShown } from './use-join-qr-shown';

const noSubscribe = () => () => undefined;
const readOrigin = () => window.location.origin;
const noOrigin = () => null;

/** True once the room keeps the pinned QR: pin, placement, any auto-hide. */
function roomKeepsJoinQrPin(state: Pick<CallState, 'settingsFeatures'>) {
  return state.settingsFeatures?.includes('joinQrPin') ?? false;
}

/**
 * Whether this person may pin the join QR for everyone: hosts and co-hosts
 * (the same permission as Activities settings), and only in a room that keeps
 * the pin, so it never silently does nothing on an older realtime Worker.
 */
export function offersJoinQrPin(
  state: Pick<CallState, 'settingsFeatures' | 'canManageParticipants' | 'role'>
) {
  return (
    (state.canManageParticipants ?? state.role === 'host') &&
    roomKeepsJoinQrPin(state)
  );
}

/**
 * The stage's join QR for one call (MEET_UX_V2 only): nothing by default, and
 * the stage overlay while a manager has pinned it for everyone. Its auto-hide
 * ends the pin. Everyone opens the QR itself from More.
 */
export function useStageJoinQr(state: CallState) {
  const enabled = useMeetCallUx();
  const shown = useJoinQrShown(state.settings, state.settingsClockSkew);
  const origin = useSyncExternalStore(noSubscribe, readOrigin, noOrigin);
  return {
    origin,
    pinned:
      enabled && shown && origin !== null && !!state.settings.joinQrPinned,
    placement: state.settings.joinQrPlacement ?? 'bottom-right',
  };
}

export type StageJoinQrState = ReturnType<typeof useStageJoinQr>;
