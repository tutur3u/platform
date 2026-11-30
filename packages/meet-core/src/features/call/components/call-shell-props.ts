export interface CallShellContentProps {
  accountId: string;
  defaultDisplayName: string;
  defaultAvatarUrl?: string;
  canReadWorkspace?: boolean;
  classroomToolsEnabled?: boolean;
  requiresAccount?: boolean;
  /** The server's `MEET_GUEST_WHITEBOARD` switch. */
  guestWhiteboard?: boolean;
  /** The server's `MEET_SAME_ROOM_AUDIO_ENABLED` switch. */
  sameRoomAudioEnabled?: boolean;
  formsEnabled?: boolean;
  /** Whether this app's API serves meeting AI settings. */
  meetingAiSettings?: boolean;
  formsTurnstileSiteKey?: string;
  leaveHref: string;
  meetingId: string;
  meetingName: string;
  realtimeUrl: string;
  token: string;
  deviceId?: string;
  wsId: string;
}
