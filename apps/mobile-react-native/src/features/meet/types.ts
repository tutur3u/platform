export type MeetParticipantRole = 'host' | 'participant' | 'viewer';

export type MeetDetailPhase = 'lobby' | 'waiting' | 'denied' | 'ended';

export type MeetDurationOption = 30 | 60 | 90 | 120;

export type MeetDurationValue = '30' | '60' | '90' | '120';

export interface MeetListItem {
  id: string;
  name: string;
  timeIso: string;
  /** Preformatted local date/time from domain logic. */
  timeLabel: string;
  recordingCount?: number;
  syncPending?: boolean;
  /** Additional fields preserved verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface MeetPlanPayload {
  id?: string;
  name: string;
  startTimeIso: string;
  durationMinutes?: MeetDurationOption;
  scheduleEndTimeIso?: string;
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface MeetParticipantItem {
  id: string;
  name: string;
  role: MeetParticipantRole;
  muted: boolean;
}

export interface MeetReviewSession {
  id: string;
  title: string;
  summary: string;
  decisions?: readonly string[];
  actionItems?: readonly string[];
  openQuestions?: readonly string[];
}

export interface MeetEstimatedCosts {
  sfuEgressLabel: string;
  durableRequestsLabel: string;
  miraCostLabel: string;
  liveCostLabel: string;
  hasUnpricedRequests?: boolean;
}

export interface MeetSettingsRecord {
  lockRoom: boolean;
  saveChat: boolean;
  shareNotes: boolean;
  shareRecordings: boolean;
  allowParticipantRecording: boolean;
  /** Additional fields preserved verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface MeetDetailData {
  id: string;
  /** Encoded room code used with `meetOrigin` to build the invite link. */
  roomCode?: string | null;
  name: string;
  phase: MeetDetailPhase;
  role: MeetParticipantRole;
  timeRemainingLabel?: string | null;
  canReadNotes?: boolean;
  participants: readonly MeetParticipantItem[];
  waitingParticipants?: readonly { id: string; name: string }[];
  reviewSessions?: readonly MeetReviewSession[];
  settings: MeetSettingsRecord;
  estimatedCosts?: MeetEstimatedCosts | null;
}
