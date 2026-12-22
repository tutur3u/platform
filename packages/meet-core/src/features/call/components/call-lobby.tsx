'use client';

import { Sparkles } from '@tuturuuu/icons';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type MutableRefObject, useEffect, useRef, useState } from 'react';
import {
  MiraJoinBox,
  type MiraJoinBoxState,
  useRememberMiraJoin,
} from '../../live-assistant/mira-join-box';
import {
  carriesMiraJoinTouch,
  peekMiraJoinChoice,
} from '../../live-assistant/mira-join-choice';
import type { MeetRoomController } from '../lib/room-controller';
import { EventGuestRejoinNotice } from './event-guest-rejoin-notice';
import { GuestLobbyUpgrade } from './guest-lobby-upgrade';
import { Lobby, type LobbyParticipant } from './lobby';
import { ConnectedPrejoin } from '../prejoin/connected-prejoin';
import { usePrejoin } from '../prejoin/prejoin-context';
import { useRoomMiraJoinSeed } from './use-room-mira';

type MediaDevice = 'microphone' | 'camera';

export type ConnectedLobbyProps = {
  room: MeetRoomController;
  /**
   * Shows the Mira box above Join where room Mira is available, seeded from
   * an earlier join screen or else the workspace default.
   */
  miraMeetingId?: string;
  participants: readonly LobbyParticipant[];
  defaultAvatarUrl?: string;
  defaultDisplayName: string;
  canReadWorkspace: boolean;
  guestRequest?: boolean;
  /** Join was pressed; the room owns the devices (lobby shown only if held). */
  joined: boolean;
  meetingName: string;
  transcriptionNotice?: string;
  outputDeviceId: string;
  onOutputDeviceChange: (deviceId: string) => void;
  prepareJoin: (audioEnabled: boolean) => boolean;
  runMediaAction: (
    action: () => Promise<void>,
    device: MediaDevice
  ) => Promise<void>;
  onJoined: () => void;
  onLeave: () => void;
  onRetry: () => void;
};

/** The redesigned pre-join stage when the join flow is on, else the original lobby. */
export function ConnectedLobby(props: ConnectedLobbyProps) {
  const prejoin = usePrejoin();
  return prejoin ? (
    <ConnectedPrejoin {...props} capture={prejoin} />
  ) : (
    <LegacyConnectedLobby {...props} />
  );
}

function LegacyConnectedLobby({
  room,
  participants,
  defaultAvatarUrl,
  defaultDisplayName,
  canReadWorkspace,
  joined,
  meetingName,
  transcriptionNotice,
  outputDeviceId,
  onOutputDeviceChange,
  prepareJoin,
  runMediaAction,
  onJoined,
  onLeave,
  onRetry,
  miraMeetingId,
}: ConnectedLobbyProps) {
  const t = useTranslations('meet.call');
  const selected = room.getSelectedDevices();
  // Last name sent with presence.join, so a blur followed by join (or a
  // blur without edits) does not resend the same name.
  const sentDisplayName = useRef<string | null>(null);
  // The Mira box state; null until seeded, so the box renders on the client.
  const [miraBox, setMiraBox] = useState<MiraJoinBoxState | null>(null);
  const rememberMira = useRememberMiraJoin();
  // The acceptance revision open on the join screen, kept by the Mira box.
  const miraRevision = useRef(0);
  const sendDisplayName = (name: string) => {
    if (name === sentDisplayName.current) return;
    sentDisplayName.current = name;
    room.setDisplayName(name, room.media);
  };

  return (
    <Lobby
      avatarUrl={defaultAvatarUrl}
      connectionStatus={room.connectionStatus}
      viewer={room.state.role === 'viewer'}
      mediaPolicy={room.mediaPolicy}
      presenceOnly={room.state.settings.transport === 'presence'}
      onPresenceChange={
        room.state.role === 'host'
          ? (enabled) =>
              room.updateSettings({ transport: enabled ? 'presence' : 'media' })
          : undefined
      }
      capturePending={room.state.role === null}
      defaultDisplayName={defaultDisplayName}
      error={room.state.error}
      initialAudioDeviceId={selected.audio}
      initialVideoDeviceId={selected.video}
      isGuest={!canReadWorkspace}
      isJoining={room.state.admission === 'connecting'}
      joined={joined}
      meetingName={room.state.title ?? meetingName}
      onDisplayNameChange={sendDisplayName}
      onJoin={({
        audioDeviceId,
        audioEnabled,
        displayName,
        outputDeviceId: nextOutputDeviceId,
        previewStream,
        videoDeviceId,
        videoEnabled,
      }) => {
        onOutputDeviceChange(nextOutputDeviceId);
        // Recorded after admission; until then the participant is off.
        if (miraMeetingId && miraBox)
          void rememberMira(miraMeetingId, miraBox, miraRevision.current).catch(
            () => undefined
          );
        if (!canReadWorkspace || displayName !== defaultDisplayName) {
          sendDisplayName(displayName);
        }
        const enableMicrophone = prepareJoin(audioEnabled);
        onJoined();
        void Promise.all([
          room.selectDevice('audio', audioDeviceId),
          room.selectDevice('video', videoDeviceId),
        ])
          .then(() => room.adoptPreview(previewStream))
          .then(() =>
            Promise.all([
              ...(enableMicrophone
                ? [runMediaAction(room.toggleMicrophone, 'microphone')]
                : []),
              ...(videoEnabled
                ? [runMediaAction(room.toggleCamera, 'camera')]
                : []),
            ])
          )
          .catch(() => toast.error(t('media_failed')));
      }}
      onLeave={onLeave}
      onOutputDeviceChange={onOutputDeviceChange}
      onRetry={onRetry}
      outputDeviceId={outputDeviceId}
      participants={participants}
      transcriptionNotice={transcriptionNotice}
      waiting={room.state.admission === 'waiting'}
      waitingExtra={
        room.state.eventRejoinRequired ? (
          <EventGuestRejoinNotice />
        ) : (
          <GuestLobbyUpgrade room={room} displayName={defaultDisplayName} />
        )
      }
      joinExtra={
        miraMeetingId ? (
          <LobbyMiraBox
            meetingId={miraMeetingId}
            box={miraBox}
            onBoxChange={setMiraBox}
            revisionRef={miraRevision}
          />
        ) : undefined
      }
    />
  );
}

/**
 * Reads the join box default for one meeting and seeds the box once: a later
 * default (a refetch, or the host changing the setting) never overwrites a
 * box the participant already toggled. An earlier join screen's choice wins.
 */
export function LobbyMiraBox({
  meetingId,
  box,
  onBoxChange,
  revisionRef,
}: {
  meetingId: string;
  box: MiraJoinBoxState | null;
  onBoxChange: (box: MiraJoinBoxState) => void;
  revisionRef: MutableRefObject<number>;
}) {
  const seed = useRoomMiraJoinSeed(meetingId);
  const seeded = useRef(false);
  const seedTicked = seed?.ticked;
  const seedRevision = seed?.revision;
  const seedLastChoice = seed?.lastChoice;
  useEffect(() => {
    if (seedRevision !== undefined) revisionRef.current = seedRevision;
  }, [seedRevision, revisionRef]);
  useEffect(() => {
    if (seeded.current || seedTicked === undefined) return;
    seeded.current = true;
    // An earlier off of this account in this meeting keeps the box unticked
    // on any device; otherwise an earlier join screen's choice wins.
    const ticked =
      seedLastChoice === 'off'
        ? false
        : (peekMiraJoinChoice(meetingId)?.ticked ?? seedTicked);
    onBoxChange({ ticked, touched: carriesMiraJoinTouch(meetingId, ticked) });
  }, [meetingId, seedTicked, seedLastChoice, onBoxChange]);
  if (!box) return null;
  return (
    <div className="space-y-2">
      {seedRevision ? <MiraLobbyNotice /> : null}
      <MiraJoinBox
        checked={box.ticked}
        onCheckedChange={(ticked) => onBoxChange({ ticked, touched: true })}
      />
    </div>
  );
}

/**
 * Tells someone outside the room that Mira is on in this meeting. It does not
 * name the host or co-host who turned it on: someone who has not been
 * admitted is not a participant yet, so the name is shown by the indicator
 * once they are in the call.
 */
function MiraLobbyNotice() {
  const t = useTranslations('meet.mira_consent');
  return (
    <p
      role="status"
      className="flex items-start gap-1.5 text-pretty font-medium text-sm"
    >
      <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />
      {t('lobby_notice')}
    </p>
  );
}
