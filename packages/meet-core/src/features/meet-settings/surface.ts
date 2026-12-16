import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { ReactNode } from 'react';
import type { MediaPolicy } from '../call/lib/media-policy';
import type { MediaDiagnostics } from '../call/lib/media-diagnostics';
import type { MeetRoomController } from '../call/lib/room-controller';
import type { PlaybackTrial } from '../call/same-room-audio/use-playback-trial';
import type { ActivityPlacementControl } from '../call/stage-layout/use-activity-placement-preference';
import type { useMeetingAi } from '../meeting-ai/use-meeting-ai';
import type { MeetSettingsPlace } from './pages';

/** The connected call, when settings are opened from inside it. */
export type MeetSettingsCall = {
  room: MeetRoomController;
  telemetry?: MediaDiagnostics;
  ai: ReturnType<typeof useMeetingAi>;
  playbackTrial?: PlaybackTrial;
  /** This person's "When opening another activity" choice. */
  placement?: ActivityPlacementControl;
};

/** The microphone, camera and speaker in use, in the call or its preview. */
export type MeetSettingsDevices = {
  audio: string;
  video: string;
  output: string;
  select: (
    kind: 'audio' | 'video' | 'output',
    deviceId: string
  ) => Promise<unknown> | void;
};

/** Everything settings need to know about where they were opened. */
export type MeetSettingsSurface = {
  place: MeetSettingsPlace;
  /** The signed-in person; null for a guest without an account. */
  account: { id: string; user?: WorkspaceUser | null } | null;
  workspace?: {
    id: string;
    /** Absent where only its id is known; a member's dialog reads it. */
    name?: string;
    /** The person belongs to the workspace. */
    member: boolean;
    /** Absent where only the server knows. */
    canManage?: boolean;
  };
  meeting?: {
    id: string;
    host: boolean;
    /** An event room; absent where only the settings route knows. */
    eventRoom?: boolean;
    /** The person may watch its saved recordings. */
    recordings?: boolean;
  };
  call?: MeetSettingsCall;
  devices?: MeetSettingsDevices;
  /** The connected room's thumbnail preference, while one is open. */
  mediaPolicy?: MediaPolicy;
  /** The app's sidebar preference, where the page has a sidebar. */
  sidebar?: ReactNode;
  canManageVersionBadge?: boolean;
  /** Turnstile site key for the check a refused profile save asks for. */
  siteKey?: string;
};
