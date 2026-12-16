import {
  MEET_WORKSPACE_ROOM_DEFAULT_KEYS,
  type MeetWorkspaceRoomDefaultKey,
} from '@tuturuuu/realtime/meet/room-defaults-schema';
import type { MeetHostSettingsPatch } from '@tuturuuu/realtime/meet';

/** Every setting the meeting pages show, apart from its one-off actions. */
export type MeetSettingKey =
  | keyof MeetHostSettingsPatch
  | 'roomMiraEnabled'
  | 'eventMode'
  | 'clearChat';

/** Why a person cannot change a setting; each one is a short sentence. */
export type SettingReason =
  | 'host'
  | 'manager'
  | 'plan'
  | 'event'
  | 'sign_in'
  | 'in_meeting';

const NOTES_KEYS: readonly string[] = ['shareNotes', 'shareNotesAfterMeeting'];
const PARTICIPANT_KEYS: readonly string[] = [
  'micsLocked',
  'camerasLocked',
  'screensLocked',
  'joinQrHidden',
  'joinQrAutoHide',
  'joinQrPinned',
  'joinQrPlacement',
];
/** Settings that share workspace data; co-hosts from outside cannot change them. */
const WORKSPACE_DATA_KEYS: readonly string[] = [
  'shareRecordings',
  'allowParticipantRecording',
  'publicLinkPreview',
  'allowAnonymousGuests',
  'saveChat',
];
const SIZE_KEYS: readonly string[] = ['maxParticipants', 'admissionClosed'];
/** What an event decides for its rooms; the room refuses changes to them. */
const EVENT_KEYS: readonly string[] = [
  'skipLobby',
  'allowAnonymousGuests',
  'maxParticipants',
];

/** What the live room says about the person looking at its settings. */
export type LiveSettingAccess = {
  host: boolean;
  cohost: boolean;
  managesParticipants: boolean;
  /** Joined as a guest or from another workspace. */
  outside: boolean;
  /** The most people the host's plan allows; absent when it is unknown. */
  maximum?: number;
  viewersAvailable: boolean;
  /** A staff host, the only one offered event mode. */
  eventHost: boolean;
  /** The meeting is an event room. */
  eventRoom?: boolean;
};

/**
 * Who may change a setting over the live connection. The room applies the same
 * rules again and refuses anything this misses.
 */
export function liveSettingReason(
  key: MeetSettingKey,
  access: LiveSettingAccess
): SettingReason | null {
  if (key === 'roomMiraEnabled') return 'manager';
  if (key === 'eventMode')
    return access.host && access.eventHost ? null : 'host';
  const allowed =
    access.host ||
    (PARTICIPANT_KEYS.includes(key) && access.managesParticipants) ||
    (access.cohost &&
      !NOTES_KEYS.includes(key) &&
      !(access.outside && WORKSPACE_DATA_KEYS.includes(key)));
  if (!allowed) return 'host';
  if (access.eventRoom && EVENT_KEYS.includes(key)) return 'event';
  if (key === 'viewersByDefault' && !access.viewersAvailable) return 'plan';
  if (SIZE_KEYS.includes(key) && access.maximum === undefined) return 'plan';
  return null;
}

/** Who may change a setting through the meeting's settings route. */
export function routeSettingReason(
  key: MeetSettingKey,
  access: {
    host: boolean;
    limits?: { maxParticipants?: number; viewersByDefault: boolean };
    eventRoom?: boolean;
  }
): SettingReason | null {
  if (key === 'roomMiraEnabled') return 'manager';
  if (!access.host) return 'host';
  if (key === 'eventMode' || key === 'clearChat') return 'in_meeting';
  if (access.eventRoom && EVENT_KEYS.includes(key)) return 'event';
  if (!access.limits) return null;
  if (key === 'viewersByDefault' && !access.limits.viewersByDefault)
    return 'plan';
  if (SIZE_KEYS.includes(key) && access.limits.maxParticipants === undefined)
    return 'plan';
  return null;
}

export const isWorkspaceDefault = (
  key: MeetSettingKey
): key is MeetWorkspaceRoomDefaultKey =>
  (MEET_WORKSPACE_ROOM_DEFAULT_KEYS as readonly string[]).includes(key);

/** Who may change what new meetings in a workspace start with. */
export function workspaceSettingReason(
  key: MeetSettingKey,
  access: { manager: boolean }
): SettingReason | null {
  if (key !== 'roomMiraEnabled' && !isWorkspaceDefault(key))
    return 'in_meeting';
  return access.manager ? null : 'manager';
}

/**
 * The reason a page states once, when nothing on it can be changed: the one
 * most of its settings have. Settings with another reason state their own.
 */
export function sharedReason(
  reasons: readonly (SettingReason | null)[]
): SettingReason | null {
  const counts = new Map<SettingReason, number>();
  for (const reason of reasons) {
    if (!reason) return null;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const [most] = [...counts].sort(([, a], [, b]) => b - a);
  return most && (most[1] > 1 || counts.size === 1) ? most[0] : null;
}
