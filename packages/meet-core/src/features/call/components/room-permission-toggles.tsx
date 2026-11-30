'use client';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { SettingsField } from '../../../../../ui/src/components/ui/custom/settings-field';
import { useLargeRoomLabels } from '../lib/large-room-labels';

/** Room media locks and lobby policy for hosts and co-hosts. */
export function RoomPermissionToggles({
  settings,
  onSettingsChange,
  onCamerasLockedChange,
  isHost,
}: {
  settings?: MeetRoomSettings;
  onSettingsChange?: (settings: Partial<MeetRoomSettings>) => void;
  onCamerasLockedChange?: (locked: boolean) => void;
  isHost: boolean;
}) {
  const labels = useLargeRoomLabels();
  const guestCopy = useTranslations('meet.call.guest_join');
  const entries = [
    { key: 'micsLocked', label: 'lock_mics', change: onSettingsChange },
    {
      key: 'camerasLocked',
      label: 'lock_cameras',
      change: onSettingsChange || onCamerasLockedChange,
    },
    { key: 'screensLocked', label: 'lock_screens', change: onSettingsChange },
    {
      key: 'skipLobby',
      label: 'skip_lobby',
      change: isHost && onSettingsChange,
    },
  ] as const;
  const visible = entries.filter(({ change }) => !!change);
  const lastLock = visible.filter(({ key }) => key !== 'skipLobby').at(-1)?.key;
  return (
    <>
      {visible.map(({ key, label }) => (
        <SettingsField
          key={key}
          label={labels(label)}
          description={
            key === 'skipLobby'
              ? labels('skip_lobby_hint')
              : key === lastLock
                ? labels('media_locks_exempt_hint')
                : undefined
          }
          layout="compact"
        >
          {(field) => (
            <Switch
              {...field}
              checked={settings?.[key] ?? false}
              onCheckedChange={(value) => {
                if (key === 'camerasLocked' && onCamerasLockedChange)
                  onCamerasLockedChange(value);
                else onSettingsChange?.({ [key]: value });
              }}
            />
          )}
        </SettingsField>
      ))}
      {isHost && onSettingsChange && (
        <SettingsField
          label={guestCopy('setting_title')}
          description={guestCopy('setting_hint')}
          layout="compact"
        >
          {(field) => (
            <Switch
              {...field}
              checked={settings?.allowAnonymousGuests ?? false}
              onCheckedChange={(value) =>
                onSettingsChange({ allowAnonymousGuests: value })
              }
            />
          )}
        </SettingsField>
      )}
    </>
  );
}
