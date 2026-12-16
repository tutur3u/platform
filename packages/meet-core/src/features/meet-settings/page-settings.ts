import { MEET_PROACTIVE_SETTING_KEYS } from '@tuturuuu/realtime/meet';
import type { MeetSettingsPageId, MeetSettingsScope } from './pages';
import type { MeetSettingKey } from './setting-access';

/** The settings each scoped page shows, in order. */
const PAGE_SETTINGS: Partial<
  Record<MeetSettingsPageId, readonly MeetSettingKey[]>
> = {
  joining: [
    'skipLobby',
    'allowAnonymousGuests',
    'publicLinkPreview',
    'admissionClosed',
    'eventMode',
    'maxParticipants',
    'viewersByDefault',
  ],
  permissions: ['micsLocked', 'camerasLocked', 'screensLocked', 'transport'],
  activities: [
    'advancedTools',
    'navigationAutoAccept',
    'personalActivities',
    'defaultActivity',
    'joinQrHidden',
    'joinQrPinned',
    'joinQrPlacement',
    'joinQrAutoHide',
  ],
  chat: [
    'saveChat',
    'hideEarlierChat',
    'clearChat',
    'shareRecordings',
    'allowParticipantRecording',
  ],
  notes: ['shareNotes', 'shareNotesAfterMeeting'],
  room_mira: ['assistantLanguage', ...MEET_PROACTIVE_SETTING_KEYS],
};

export function pageSettings(
  page: MeetSettingsPageId,
  scope: MeetSettingsScope
): readonly MeetSettingKey[] {
  const settings = PAGE_SETTINGS[page] ?? [];
  return page === 'room_mira' && scope === 'workspace'
    ? ['roomMiraEnabled', ...settings]
    : settings;
}
