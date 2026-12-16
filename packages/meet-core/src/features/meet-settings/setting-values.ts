import {
  effectiveProactiveSettings,
  hidesEarlierChat,
  type MeetHostSettingsPatch,
  type MeetRoomSettings,
} from '@tuturuuu/realtime/meet';
import {
  type EffectiveRoomDefaults,
  effectiveRoomDefaults,
  PLATFORM_ROOM_DEFAULTS,
  storedRoomDefaults,
  type WorkspaceMeetSettings,
} from '../workspace-settings/settings';
import { isWorkspaceDefault, type MeetSettingKey } from './setting-access';

/** What a control shows: every setting resolved to the value in effect. */
export type SettingValues = EffectiveRoomDefaults &
  Pick<
    MeetHostSettingsPatch,
    'joinQrAutoHide' | 'joinQrPlacement' | 'defaultActivity'
  > & {
    admissionClosed: boolean;
    hideEarlierChat: boolean;
    joinQrHidden: boolean;
    joinQrPinned: boolean;
    personalActivities: boolean;
    transport: 'media' | 'presence';
    roomMiraEnabled?: boolean;
  };

/** A change; an undefined value returns a workspace default to the platform's. */
export type SettingsPatch = Partial<MeetHostSettingsPatch> & {
  roomMiraEnabled?: boolean;
};

const MEETING_ONLY = {
  admissionClosed: false,
  defaultActivity: null,
  hideEarlierChat: true,
  joinQrAutoHide: null,
  joinQrHidden: false,
  joinQrPinned: false,
  joinQrPlacement: 'bottom-right',
  personalActivities: true,
  transport: 'media',
} as const;

const withoutUnset = <T extends object>(values: T) =>
  Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined)
  ) as Partial<T>;

/** One meeting's settings with the platform filling what it never chose. */
export function meetingSettingValues(
  settings: Partial<MeetRoomSettings>,
  maximum?: number
): SettingValues {
  return {
    ...PLATFORM_ROOM_DEFAULTS,
    ...MEETING_ONLY,
    maxParticipants: maximum,
    ...withoutUnset(settings),
    ...effectiveProactiveSettings(settings),
    hideEarlierChat: hidesEarlierChat(settings),
  };
}

/** What new meetings in the workspace start with. */
export function workspaceSettingValues(
  saved: WorkspaceMeetSettings
): SettingValues {
  return {
    ...MEETING_ONLY,
    ...effectiveRoomDefaults(saved.roomDefaults),
    roomMiraEnabled: saved.roomMiraEnabled,
  };
}

/**
 * The full set of defaults to store after one change. The API replaces the
 * whole set, so the change is applied to what the workspace holds now.
 */
export function workspaceUpdate(
  saved: WorkspaceMeetSettings,
  patch: SettingsPatch
): Pick<WorkspaceMeetSettings, 'roomDefaults' | 'roomMiraEnabled'> {
  const { roomMiraEnabled = saved.roomMiraEnabled, ...changes } = patch;
  return {
    roomDefaults: storedRoomDefaults({
      ...effectiveRoomDefaults(saved.roomDefaults),
      ...(Object.fromEntries(
        Object.entries(changes).filter(([key]) =>
          isWorkspaceDefault(key as MeetSettingKey)
        )
      ) as Partial<EffectiveRoomDefaults>),
    }),
    roomMiraEnabled,
  };
}
