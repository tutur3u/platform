'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { AudioProcessing } from '../lib/audio-processing';
import type { MeetRoomController } from '../lib/room-controller';

export function AudioProcessingSettings({
  room,
}: {
  room: MeetRoomController;
}) {
  const t = useTranslations('meet.call');
  const [settings, setSettings] = useState(room.getAudioProcessing);
  const [busy, setBusy] = useState(false);
  const actual = room.getAudioProcessingSettings();
  const supported =
    typeof navigator === 'undefined'
      ? {}
      : (navigator.mediaDevices?.getSupportedConstraints?.() ?? {});
  const options = [
    ['echoCancellation', 'audio_echo_cancellation'],
    ['noiseSuppression', 'audio_noise_suppression'],
    ['autoGainControl', 'audio_auto_gain'],
  ] as const;
  const update = async (key: keyof AudioProcessing, value: boolean) => {
    setBusy(true);
    try {
      const next = { ...settings, [key]: value };
      await room.setAudioProcessing(next);
      setSettings(next);
    } catch {
      toast.error(t('audio_processing_failed'));
    } finally {
      setBusy(false);
    }
  };
  // Rows of the Microphone section: each switch says whether the browser
  // actually applied it, which is what tells people a toggle did nothing.
  return options.map(([key, label]) => (
    <SettingItemTab
      key={key}
      layout="compact"
      title={<Label htmlFor={`meet-${key}`}>{t(label)}</Label>}
      description={t(
        !supported[key]
          ? 'audio_processing_unsupported'
          : actual?.[key] === true ||
              (key === 'echoCancellation' &&
                ['all', 'remote-only'].includes(String(actual?.[key])))
            ? 'audio_processing_active'
            : actual?.[key] === false
              ? 'audio_processing_inactive'
              : 'audio_processing_unverified'
      )}
    >
      <Switch
        id={`meet-${key}`}
        checked={settings[key]}
        disabled={busy || !supported[key]}
        onCheckedChange={(value) => void update(key, value)}
      />
    </SettingItemTab>
  ));
}
