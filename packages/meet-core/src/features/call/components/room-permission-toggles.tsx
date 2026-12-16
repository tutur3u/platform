'use client';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { SettingsField } from '../../../../../ui/src/components/ui/custom/settings-field';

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
  const t = useTranslations('meet.settings');
  const entries = [
    { key: 'micsLocked', change: onSettingsChange },
    {
      key: 'camerasLocked',
      change: onSettingsChange || onCamerasLockedChange,
    },
    { key: 'screensLocked', change: onSettingsChange },
    {
      key: 'skipLobby',
      change: isHost && onSettingsChange,
    },
  ] as const;
  const visible = entries.filter(({ change }) => !!change);
  const lastLock = visible.filter(({ key }) => key !== 'skipLobby').at(-1)?.key;
  return (
    <>
      {visible.map(({ key }) => (
        <SettingsField
          key={key}
          label={t(`fields.${key}`)}
          description={
            key === 'skipLobby'
              ? t('hints.skipLobby')
              : key === lastLock
                ? t('hints.screensLocked')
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
          label={t('fields.allowAnonymousGuests')}
          description={t('hints.allowAnonymousGuests')}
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
