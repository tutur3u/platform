'use client';
import type { MeetRoomController } from '../lib/room-controller';
import { usePlaybackTrial } from '../same-room-audio/use-playback-trial';
import { useCallNotifications } from './use-call-notifications';
import { useCueOutput, useCueOutputSink } from './use-cue-output';
import { useSharedRoomAudio } from './use-shared-room-audio';

/**
 * The call's audio wiring: same-room shared audio, the playback trial, and
 * one cue output on the chosen speaker that call and room timer cues share,
 * so a call holds one cue audio context.
 */
export function useCallShellAudio({
  room,
  meetingId,
  inCall,
  sameRoomGroupsEnabled,
  outputDeviceId,
  openPanel,
  activePanel,
}: {
  room: MeetRoomController;
  meetingId: string;
  inCall: boolean;
  sameRoomGroupsEnabled: boolean;
  /** The chosen speaker; empty for the system default. */
  outputDeviceId: string;
  openPanel: (panel: 'chat' | 'participants') => void;
  activePanel: 'chat' | 'participants' | null;
}) {
  const sharedAudio = useSharedRoomAudio(room, inCall, {
    sameRoomGroupsEnabled,
    callId: meetingId,
  });
  const playbackTrial = usePlaybackTrial(room, meetingId, inCall);
  const output = useCueOutput();
  useCueOutputSink(output, outputDeviceId);
  useCallNotifications({
    state: room.state,
    enabled: inCall,
    connected: room.connectionStatus === 'open',
    openPanel,
    activePanel,
    audioSuppressed: sharedAudio.shared,
    output,
  });
  return { sharedAudio, playbackTrial };
}
