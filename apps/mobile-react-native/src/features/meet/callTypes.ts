import type { MeetParticipantRole } from './types';

export type MeetCallAdmission =
  | 'waiting'
  | 'admitted'
  | 'declined'
  | 'removed'
  | 'ended';

export type MeetCallConnectionState =
  | 'joining'
  | 'device-choice'
  | 'open'
  | 'reconnecting'
  | 'error';

export type MeetCallDeviceJoinMode = 'switch' | 'additional';

export type MeetCallReaction =
  | 'like'
  | 'heart'
  | 'clap'
  | 'laugh'
  | 'wow'
  | 'celebrate';

export type MeetMediaFailureStage =
  | 'capture'
  | 'send'
  | 'session'
  | 'publish'
  | 'receive'
  | 'connect'
  | 'unknown';

export type MeetPhonePermissionIssue =
  | 'microphone'
  | 'camera'
  | 'screen-share'
  | 'media';

export type MeetCallNoticeKind = 'joined' | 'waiting' | 'chat';

export type MeetWorkspaceTier =
  | 'FREE'
  | 'PLUS'
  | 'PRO'
  | 'MAX'
  | 'ULTRA'
  | 'ENTERPRISE';

export type MeetMiraReviewAction = 'approve' | 'deny' | 'share' | 'discard';

export type MeetCollaborationAction =
  | 'room'
  | 'document'
  | 'programming'
  | 'readRun'
  | 'readTest'
  | 'select'
  | 'create'
  | 'run'
  | 'test'
  | 'checkpoint';

export interface MeetCallPermissions {
  canAdmitWaiting?: boolean;
  canDeclineWaiting?: boolean;
  canMuteParticipant?: boolean;
  canRemoveParticipant?: boolean;
  canForgetApproval?: boolean;
  canEndForAll?: boolean;
  canManageSettings?: boolean;
  canViewCosts?: boolean;
  canShareScreen?: boolean;
}

export interface MeetCallParticipant {
  id: string;
  name: string;
  role: MeetParticipantRole;
  micEnabled: boolean;
  cameraEnabled?: boolean;
  handRaised?: boolean;
  recentReaction?: MeetCallReaction | null;
  isLocal?: boolean;
}

export interface MeetCallScreenTile {
  id: string;
  participantId: string;
  participantName: string;
}

export interface MeetCallWaitingParticipant {
  id: string;
  name: string;
}

export interface MeetCallApprovedParticipant {
  id: string;
  name: string;
}

export interface MeetCallNoticeItem {
  id: string;
  kind: MeetCallNoticeKind;
  name: string;
  body?: string;
}

export interface MeetCallChatMessage {
  id: string;
  userId: string;
  displayName: string;
  body: string;
  assistant?: boolean;
  createdAtIso?: string;
}

export interface MeetPersonalChatTurn {
  id: string;
  body: string;
  assistant: boolean;
}

export interface MeetMiraReviewApproval {
  toolName: string;
  input: unknown;
}

export interface MeetMiraReviewItem {
  id: string;
  revision: number;
  workspaceName: string;
  text?: string;
  status: 'ready' | 'interrupted' | string;
  approvals?: readonly MeetMiraReviewApproval[];
}

export interface MeetMiraReviewDecisionPayload {
  messageId: string;
  revision: number;
  action: MeetMiraReviewAction;
}

export type MeetCallVideoSlot =
  | { kind: 'local'; participantId: string }
  | { kind: 'remote'; participantId: string }
  | { kind: 'screen'; participantId: string; streamId: string };

export interface MeetCollaborationBridgeRequest {
  nonce: string;
  action: string;
  payload?: unknown;
}

export type MeetCallTextSegment =
  | { kind: 'text'; text: string }
  | {
      kind: 'link';
      text: string;
      href: string;
      host: string;
      scheme: 'https' | 'mailto';
    };

export type MeetRoomTimerKind = 'unlimited' | 'hidden' | 'visible';

export type MeetRoomTimerUrgency = 'normal' | 'warning' | 'critical';

export interface MeetRoomTimerState {
  kind: MeetRoomTimerKind;
  remainingMs: number | null;
  remainingSeconds: number | null;
  fraction: number;
  urgency: MeetRoomTimerUrgency;
  isTimerVisible: boolean;
}
