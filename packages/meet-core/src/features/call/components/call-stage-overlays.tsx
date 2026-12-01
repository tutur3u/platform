'use client';

import {
  offersJoinQrOptions,
  roomKeepsJoinQrPin,
  type StageJoinQrState,
} from '../hooks/use-stage-join-qr';
import type { MeetRoomController } from '../lib/room-controller';
import { useCallStageOverlayEntries } from '../stage-overlay/call-stage-overlay-entries';
import { StageOverlaySlot } from '../stage-overlay/stage-overlay-slot';
import { ReactionOverlay } from './reaction-overlay';
import { ScreenAudioStatus } from './screen-audio-status';
import { useContext } from 'react';
import { MiraFixRequestRelay } from './mira-fix-request-relay';
import { CallPanelOwnerContext } from './resizable-call-panel';
import { MiraSuggestions } from './mira-suggestions';
import { MiraVoiceBar } from './mira-voice-bar';
import { StageJoinQr } from './stage-join-qr';
import { useProactiveMira } from './use-proactive-mira';
import { useRoomMiraConsent } from './use-room-mira';

/** Top-left status for this person's screen share audio, over the stage. */
export function StageScreenAudio({ stream }: { stream: MediaStream | null }) {
  if (!stream) return null;
  return (
    <div className="absolute top-3 left-3 z-20">
      <ScreenAudioStatus key={stream.id} stream={stream} />
    </div>
  );
}

/**
 * The overlays painted after the stage: floating reactions, the join QR, and
 * the shared overlay slot with the room timer and a pinned join QR. Hosts
 * and co-hosts get the QR's room options once the room keeps them.
 */
export function CallStageOverlays({
  meetingId,
  room,
  qr,
  setDrawer,
}: {
  meetingId: string;
  room: MeetRoomController;
  qr: StageJoinQrState;
  /** Opens the chat panel, where a prepared Mira prompt waits. */
  setDrawer?: (drawer: 'chat') => void;
}) {
  const { state } = room;
  // Proactive room Mira runs for the signed-in account that owns this call
  // panel; the room's consent read keeps it off where Mira is unavailable.
  const accountId = useContext(CallPanelOwnerContext);
  const mira = !!accountId && !!setDrawer;
  const roomMira = useRoomMiraConsent(meetingId, mira);
  useProactiveMira({
    meetingId,
    chat: state.chat,
    selfUserId: state.selfUserId,
    accountId: accountId ?? '',
    roomEnabled: mira && state.settings.miraProactive !== false,
  });
  const onSettings = offersJoinQrOptions(state)
    ? room.updateSettings
    : undefined;
  const pinnable = roomKeepsJoinQrPin(state);
  const entries = useCallStageOverlayEntries({
    meetingId,
    state,
    qr,
    onSettings: pinnable ? onSettings : undefined,
  });
  return (
    <>
      <ReactionOverlay state={state} />
      <StageJoinQr
        meetingId={meetingId}
        qr={qr}
        settings={state.settings}
        onSettings={onSettings}
        pinnable={pinnable}
      />
      <StageOverlaySlot entries={entries} />
      {mira && <MiraFixRequestRelay sendChat={room.sendChat} />}
      {mira && (
        <MiraVoiceBar
          meetingId={meetingId}
          state={state}
          available={roomMira.data?.available === true}
        />
      )}
      {mira && (
        <MiraSuggestions
          chat={state.chat}
          manages={!!(state.canManageParticipants ?? state.role === 'host')}
          available={roomMira.data?.available === true}
          onOpenChat={() => setDrawer?.('chat')}
        />
      )}
    </>
  );
}
