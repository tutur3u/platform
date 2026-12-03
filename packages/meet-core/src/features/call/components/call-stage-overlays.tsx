'use client';

import { useMiraActivityFeedback } from '../hooks/use-mira-activity-feedback';
import { useMiraStageTile } from '../hooks/use-mira-room-voice';

import {
  offersJoinQrPin,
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
import { MiraCaptionStrip } from './mira-caption-strip';
import { MiraSpokenAnswerPopup } from './mira-spoken-answer-popup';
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
 * The overlays painted after the stage: floating reactions, and the shared
 * overlay slot with the room timer and a pinned join QR. Hosts and co-hosts
 * get the pinned QR's options once the room keeps them.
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
    roomEnabled: mira,
    settings: state.settings,
  });
  useMiraActivityFeedback(
    state.miraSpokenMissedId,
    room.dismissMiraSpokenMissed
  );
  const miraTile = useMiraStageTile(room);
  const entries = useCallStageOverlayEntries({
    meetingId,
    state,
    qr,
    onSettings: offersJoinQrPin(state) ? room.updateSettings : undefined,
  });
  return (
    <>
      <ReactionOverlay state={state} />
      <StageOverlaySlot entries={entries} />
      {state.miraVoice && (
        <MiraCaptionStrip
          captions={state.miraVoiceCaptions ?? []}
          speaking={miraTile.state === 'speaking'}
          hearingYou={miraTile.state === 'hearing-you'}
        />
      )}
      {setDrawer && (
        <MiraSpokenAnswerPopup
          chat={state.chat}
          meetingId={meetingId}
          onOpenChat={() => setDrawer('chat')}
        />
      )}
      {mira && (
        <MiraFixRequestRelay meetingId={meetingId} sendChat={room.sendChat} />
      )}
      {mira && (
        <MiraSuggestions
          chat={state.chat}
          manages={!!(state.canManageParticipants ?? state.role === 'host')}
          available={roomMira.data?.available === true}
          settings={state.settings}
          onOpenChat={() => setDrawer?.('chat')}
        />
      )}
    </>
  );
}
