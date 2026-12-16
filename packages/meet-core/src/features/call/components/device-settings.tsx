'use client';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type {
  MeetSettingsDevices,
  MeetSettingsSurface,
} from '../../meet-settings/surface';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import { createMediaPolicy } from '../lib/media-policy';
import { AudioProcessingSettings } from './audio-processing-settings';
import { BandwidthSetting } from './bandwidth-setting';
import { DeviceSelectRow } from './device-select-row';
import { MeetSettingsStack } from './meet-settings-card';
import { MicrophoneRecovery } from './microphone-recovery';
import { SoundCueSettings } from './sound-cue-settings';
import { ThumbnailModeSetting } from './thumbnail-mode-setting';

type DeviceKind = Parameters<MeetSettingsDevices['select']>[0];

/**
 * The Audio and video settings page: one section per device, what video costs,
 * the sounds, then the recovery actions people reach for when audio or a
 * device goes missing. Devices are chosen for one call or its preview, so
 * elsewhere their controls say so.
 */
export function DeviceSettings({
  surface,
}: {
  surface: Pick<MeetSettingsSurface, 'call' | 'devices' | 'mediaPolicy'>;
}) {
  const t = useTranslations('meet.call');
  const labels = useLargeRoomLabels();
  const reasons = useTranslations('meet.settings.reasons');
  const { call, devices: chosen } = surface;
  const room = call?.room;
  const [busy, setBusy] = useState(false);
  // The room names its devices only when asked, so a change asks again.
  const [, setRevision] = useState(0);
  const selected = { ...chosen, ...room?.getSelectedDevices() };
  // Outside a call the preference is still this device's to keep.
  const [ownPolicy] = useState(() =>
    (room?.mediaPolicy ?? surface.mediaPolicy) ? undefined : createMediaPolicy()
  );
  const reason = chosen ? undefined : reasons('in_meeting');
  const devices = useQuery({
    queryKey: ['meet-devices'],
    queryFn: () => navigator.mediaDevices.enumerateDevices(),
    enabled: !!chosen,
    retry: false,
    gcTime: 0,
  });
  const { refetch } = devices;
  const listening = !!chosen;
  useEffect(() => {
    if (!listening) return;
    const refresh = () => void refetch();
    navigator.mediaDevices?.addEventListener('devicechange', refresh);
    return () =>
      navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  }, [listening, refetch]);
  const outputSupported =
    typeof HTMLMediaElement !== 'undefined' &&
    'setSinkId' in HTMLMediaElement.prototype;
  const change = async (kind: DeviceKind, value: string) => {
    setBusy(true);
    try {
      await chosen?.select(kind, value === 'default' ? '' : value);
      setRevision((revision) => revision + 1);
    } catch {
      toast.error(t('device_change_failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <MeetSettingsStack className="gap-8">
      <SettingsSection title={t('audio_input')}>
        <DeviceSelectRow
          kind="audioinput"
          label={t('audio_input')}
          devices={devices.data}
          value={selected.audio || 'default'}
          disabled={busy}
          reason={reason}
          onChange={(value) => void change('audio', value)}
        />
        <AudioProcessingSettings room={room} />
      </SettingsSection>
      <SettingsSection title={t('video_input')}>
        <DeviceSelectRow
          kind="videoinput"
          label={t('video_input')}
          devices={devices.data}
          value={selected.video || 'default'}
          disabled={busy}
          reason={reason}
          onChange={(value) => void change('video', value)}
        />
      </SettingsSection>
      <SettingsSection title={t('audio_output')}>
        <DeviceSelectRow
          kind="audiooutput"
          label={t('audio_output')}
          devices={devices.data}
          value={chosen?.output || 'default'}
          disabled={busy}
          reason={reason}
          unsupported={!outputSupported}
          onChange={(value) => void change('output', value)}
        />
      </SettingsSection>
      <SettingsSection title={labels('settings_large_room')}>
        <BandwidthSetting room={room} />
        <ThumbnailModeSetting
          policy={room?.mediaPolicy ?? surface.mediaPolicy ?? ownPolicy}
        />
      </SettingsSection>
      {/* Sound cues play through the speakers, so they live with devices. */}
      <SoundCueSettings />
      {chosen && (
        <SettingsSection
          title={t('troubleshooting')}
          description={t('audio_echo_help')}
        >
          {room && (
            <MicrophoneRecovery
              room={room}
              disabled={busy}
              hasDefaultInput={devices.data?.some(
                (device) => device.kind === 'audioinput'
              )}
              onDefaultInput={() => setRevision((revision) => revision + 1)}
            />
          )}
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
              onClick={() => void refetch()}
            >
              <RefreshCw className="size-4" />
              {t('connection_refresh')}
            </Button>
          </SettingItemTab>
        </SettingsSection>
      )}
    </MeetSettingsStack>
  );
}
