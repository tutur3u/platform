'use client';
import { MeetLivePanel } from '@tuturuuu/meet-core/features/live-assistant/live-panel';
import type { ComponentProps } from 'react';
import { SelfCaptureLeaveContext } from '../../meeting-ai/use-self-speaker-capture';
import type { ContextType } from 'react';
import { TranscriptControls } from '../../meeting-ai/transcript-controls';
import type { CallState } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { MeetSettingsMount } from '../../meet-settings/settings-mount';
import type { MeetSettingsCall } from '../../meet-settings/surface';
import type { PlaybackTrial } from '../same-room-audio/use-playback-trial';
import { useActivityPlacementPreference } from '../stage-layout/use-activity-placement-preference';
import { privateMiraUsers } from '../../live-assistant/room-audio';
import { CallAttendance } from './call-clock';
import { CallHeaderActions, type CallHeaderSlot } from './call-header-actions';
import { RoomMiraNotice } from './room-mira-notice';
import { PlaybackVolumeSection } from './playback-volume';
import { ShareMeetingButton } from './share-meeting';
import { SharedAudioControl } from './shared-audio-control';

type Media = 'microphone' | 'camera' | 'screen';

/**
 * Builds the room controls that came from the call header, for one place in
 * the call bar (`slot`; see `CallHeaderActions`).
 */
export function CallHeaderControls({
  slot,
  accountId,
  ai,
  busyDevices,
  canManage,
  canReadWorkspace,
  guest,
  drainSelf,
  meetingId,
  meetingName,
  onLeave,
  onOutput,
  outputDeviceId,
  participants,
  playbackTrial,
  presenceOnly,
  room,
  runMediaAction,
  sharedAudio,
  state,
  telemetry,
  wsId,
}: {
  slot: CallHeaderSlot;
  accountId: string;
  ai: MeetSettingsCall['ai'];
  busyDevices: { microphone?: boolean };
  canManage: boolean;
  canReadWorkspace: boolean;
  /** The viewer has no account, so transcript consent offers the guest path. */
  guest: boolean;
  drainSelf?: ContextType<typeof SelfCaptureLeaveContext>;
  meetingId: string;
  meetingName: string;
  onLeave: () => void;
  onOutput: (deviceId: string) => void;
  outputDeviceId: string;
  participants: ComponentProps<typeof PlaybackVolumeSection>['participants'];
  playbackTrial?: PlaybackTrial;
  presenceOnly: boolean;
  room: MeetRoomController;
  runMediaAction: (action: () => Promise<void>, device: Media) => Promise<void>;
  sharedAudio: ComponentProps<typeof SharedAudioControl>['audio'] & {
    microphonePaused: boolean;
  };
  state: CallState;
  telemetry: MeetSettingsCall['telemetry'];
  wsId: string;
}) {
  const placement = useActivityPlacementPreference(accountId, meetingId);
  const miraAcceptanceEventId = state.chat.findLast(
    ({ notice }) => notice?.kind === 'mira.on' || notice?.kind === 'mira.off'
  )?.id;
  return (
    <CallHeaderActions
      slot={slot}
      roomMira={
        // The one Mira control; it names who turned Mira on for the whole call.
        <RoomMiraNotice
          meetingId={meetingId}
          accountId={accountId}
          privateUsers={privateMiraUsers(room.state.participants)}
          acceptanceEventId={miraAcceptanceEventId}
        />
      }
      attendance={<CallAttendance meetingId={meetingId} state={state} />}
      notice={
        <SelfCaptureLeaveContext.Provider value={drainSelf ?? null}>
          <TranscriptControls
            guest={guest}
            meetingId={meetingId}
            room={room}
            wsId={wsId}
          />
        </SelfCaptureLeaveContext.Provider>
      }
      mira={
        presenceOnly ? undefined : (
          <MeetLivePanel
            wsId={wsId}
            accountId={accountId}
            key="live-assistant"
            onLeave={onLeave}
            room={room}
            meetingId={meetingId}
            outputDeviceId={outputDeviceId}
            canManage={canManage}
            audioSuppressed={sharedAudio.microphonePaused}
          />
        )
      }
      audio={
        presenceOnly ? undefined : (
          <SharedAudioControl
            audio={sharedAudio}
            busy={!!busyDevices.microphone}
            participants={state.participants}
            selfUserId={state.selfUserId}
            viewer={state.role === 'viewer'}
            onShare={() => void runMediaAction(sharedAudio.share, 'microphone')}
            onUseMicrophone={() =>
              void runMediaAction(sharedAudio.useOwnMicrophone, 'microphone')
            }
            volume={
              <PlaybackVolumeSection
                participants={participants}
                selfUserId={state.selfUserId}
              />
            }
          />
        )
      }
      settings={(fallback) => (
        <MeetSettingsMount
          place="call"
          call={{ room, telemetry, ai, playbackTrial, placement }}
          devices={{
            ...room.getSelectedDevices(),
            output: outputDeviceId,
            select: (kind, deviceId) =>
              kind === 'output'
                ? onOutput(deviceId)
                : room.selectDevice(kind, deviceId),
          }}
          meeting={{ id: meetingId, host: canManage }}
          fallback={fallback}
        />
      )}
      share={
        <ShareMeetingButton
          mail={{
            workspaceId: wsId,
            actorId: accountId,
            canReadWorkspace,
            canManage,
          }}
          meetingId={meetingId}
          meetingName={room.state.title ?? meetingName}
        />
      }
    />
  );
}
