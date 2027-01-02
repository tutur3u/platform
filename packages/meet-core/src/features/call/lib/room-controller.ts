import type {
  MeetMediaState,
  MeetRealtimeTrackKind,
} from '@tuturuuu/realtime/meet';
import type { CallState } from './call-state';
import type { CameraLook } from './camera-effects';
import type { MediaDiagnostics } from './media-diagnostics';
import type { RemoteMedia } from './remote-streams';
import type { createRoomActions } from './room-actions';
import type { MeetSignalingStatus } from './signaling';

export interface UseMeetRoomOptions {
  meetingId: string;
  realtimeUrl: string;
  token: string;
  deviceId?: string;
  wsId: string;
}

export interface MeetRoomController extends ReturnType<
  typeof createRoomActions
> {
  /** Reconnects with a fresh token, e.g. after a waiting guest verified. */
  renewSession: () => void;
  getAudioProcessing: () => import('./audio-processing').AudioProcessing;
  getAudioProcessingSettings: () => MediaTrackSettings | null;
  setAudioProcessing: (
    settings: import('./audio-processing').AudioProcessing
  ) => Promise<void>;
  getSelectedDevices: () => {
    audio: string;
    video: string;
    microphoneRevision: number;
  };
  getBandwidthMode: () => import('./bandwidth').BandwidthMode;
  microphoneMissing: boolean;
  useDefaultMicrophone: () => Promise<void>;
  selectDevice: (kind: 'audio' | 'video', deviceId: string) => Promise<void>;
  setBandwidthMode: (mode: import('./bandwidth').BandwidthMode) => void;
  /** Ends camera, microphone and screen for good; the room stays connected. */
  endCapture: () => void;
  leave: () => void;
  /** Publishes the focused activity, follow target and open board as presence. */
  updateActivityPresence: (
    update: import('../hooks/use-presence-publisher').ActivityPresenceUpdate
  ) => void;
  adoptPreview: (stream: MediaStream | null) => Promise<void>;
  cameraLook: CameraLook;
  setCameraLook: (look: CameraLook) => Promise<void>;
  remoteMedia: RemoteMedia;
  screenStream: MediaStream | null;
  connectionStatus: MeetSignalingStatus;
  getMediaDiagnostics: () => Promise<MediaDiagnostics>;
  reconnectMedia: () => void;
  /** `unavailable` once automatic receive recovery has used its retries. */
  receiveStatus: import('./receive-recovery').ReceiveStatus;
  decideAdmission: (userId: string, admit: boolean) => void;
  localStream: MediaStream | null;
  localPreview: MediaStream | null;
  media: MeetMediaState;
  muteParticipant: (userId: string, kinds: MeetRealtimeTrackKind[]) => void;
  raiseHand: (raised: boolean) => void;
  removeParticipant: (userId: string) => void;
  remoteStreams: Record<string, MediaStream>;

  setRecordingState: (state: 'recording' | 'idle', sessionId?: string) => void;
  state: CallState;
  dismissMiraSpokenMissed?: (turnId: string) => void;
  toggleCamera: () => Promise<void>;
  toggleMicrophone: () => Promise<void>;
  /** Idempotent mute, including pending microphone acquisition. */
  muteMicrophone: () => Promise<void>;
  unmuteMicrophone: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  /** Shares something else; the current share stays until it is chosen. */
  switchScreenShare: () => Promise<void>;
}
