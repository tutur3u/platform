'use client';
import { useQuery } from '@tanstack/react-query';
import { Bell, RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { MeetRoomController } from '../lib/room-controller';
import { AudioProcessingSettings } from './audio-processing-settings';
import { DeviceSelectRow } from './device-select-row';
import { MeetSettingsStack } from './meet-settings-card';
import { MicrophoneRecovery } from './microphone-recovery';

/**
 * The Devices settings page: one section per device, then the recovery
 * actions people reach for when audio or a device goes missing.
 */
export function DeviceSettings({
  room,
  outputDeviceId,
  onOutput,
  sound,
  onSound,
}: {
  room: MeetRoomController;
  outputDeviceId: string;
  onOutput: (id: string) => void;
  /** Notification sounds play through the speakers, so they live here. */
  sound?: boolean;
  onSound?: () => void;
}) {
  const t = useTranslations('meet.call');
  const [selected, setSelected] = useState(() => {
    const devices = room.getSelectedDevices();
    return {
      audio: devices.audio || 'default',
      video: devices.video || 'default',
    };
  });
  const [busy, setBusy] = useState(false);
  const devices = useQuery({
    queryKey: ['meet-devices'],
    queryFn: () => navigator.mediaDevices.enumerateDevices(),
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    const refresh = () => void devices.refetch();
    navigator.mediaDevices?.addEventListener('devicechange', refresh);
    return () =>
      navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  }, [devices.refetch]);
  const outputSupported =
    typeof HTMLMediaElement !== 'undefined' &&
    'setSinkId' in HTMLMediaElement.prototype;
  const change = async (key: 'audio' | 'video' | 'output', value: string) => {
    setBusy(true);
    try {
      if (key === 'output') onOutput(value === 'default' ? '' : value);
      else {
        await room.selectDevice(key, value === 'default' ? '' : value);
        setSelected((previous) => ({ ...previous, [key]: value }));
      }
    } catch {
      toast.error(t('device_change_failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <MeetSettingsStack className="gap-6">
      <SettingsSection title={t('audio_input')}>
        <DeviceSelectRow
          kind="audioinput"
          label={t('audio_input')}
          devices={devices.data}
          value={selected.audio}
          disabled={busy}
          onChange={(value) => void change('audio', value)}
        />
        <AudioProcessingSettings room={room} />
      </SettingsSection>
      <SettingsSection title={t('video_input')}>
        <DeviceSelectRow
          kind="videoinput"
          label={t('video_input')}
          devices={devices.data}
          value={selected.video}
          disabled={busy}
          onChange={(value) => void change('video', value)}
        />
      </SettingsSection>
      <SettingsSection title={t('audio_output')}>
        <DeviceSelectRow
          kind="audiooutput"
          label={t('audio_output')}
          devices={devices.data}
          value={outputDeviceId || 'default'}
          disabled={busy}
          unsupported={!outputSupported}
          onChange={(value) => void change('output', value)}
        />
        {onSound && (
          <SettingItemTab
            layout="compact"
            icon={<Bell className="size-4" />}
            title={
              <Label htmlFor="meet-notification-sounds">
                {t('notification_sounds')}
              </Label>
            }
          >
            <Switch
              id="meet-notification-sounds"
              checked={!!sound}
              onCheckedChange={onSound}
            />
          </SettingItemTab>
        )}
      </SettingsSection>
      <SettingsSection
        title={t('troubleshooting')}
        description={t('audio_echo_help')}
      >
        <MicrophoneRecovery
          room={room}
          disabled={busy}
          hasDefaultInput={devices.data?.some(
            (device) => device.kind === 'audioinput'
          )}
          onDefaultInput={() =>
            setSelected((previous) => ({ ...previous, audio: 'default' }))
          }
        />
        <SettingItemTab
          layout="compact"
          title={t('refresh_devices')}
          description={t('device_settings_hint')}
        >
          <Button
            variant="outline"
            size="sm"
            disabled={devices.isFetching}
            aria-label={t('refresh_devices')}
            onClick={() => void devices.refetch()}
          >
            <RefreshCw className="size-4" />
            {t('connection_refresh')}
          </Button>
        </SettingItemTab>
      </SettingsSection>
    </MeetSettingsStack>
  );
}
