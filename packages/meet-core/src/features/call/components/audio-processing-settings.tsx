'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  type AudioProcessing,
  DEFAULT_AUDIO_PROCESSING,
} from '../lib/audio-processing';
import type { MeetRoomController } from '../lib/room-controller';

export function AudioProcessingSettings({
  room,
}: {
  /** The connected call; these switches act on its microphone. */
  room?: Pick<
    MeetRoomController,
    'getAudioProcessing' | 'getAudioProcessingSettings' | 'setAudioProcessing'
  >;
}) {
  const t = useTranslations('meet.call');
  const reasons = useTranslations('meet.settings.reasons');
  const [settings, setSettings] = useState(
    () => room?.getAudioProcessing() ?? DEFAULT_AUDIO_PROCESSING
  );
  const [busy, setBusy] = useState(false);
  const actual = room?.getAudioProcessingSettings();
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
    if (!room) return;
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
  // Each switch says whether the browser actually applied it, which is what
  // tells people a toggle did nothing.
  const status = (key: keyof AudioProcessing) =>
    !supported[key]
      ? 'audio_processing_unsupported'
      : actual?.[key] === true ||
          (key === 'echoCancellation' &&
            ['all', 'remote-only'].includes(String(actual?.[key])))
        ? 'audio_processing_active'
        : actual?.[key] === false
          ? 'audio_processing_inactive'
          : 'audio_processing_unverified';
  // Rows of the Microphone section.
  return options.map(([key, label]) => (
    <SettingItemTab
      key={key}
      layout="compact"
      title={<Label htmlFor={`meet-${key}`}>{t(label)}</Label>}
      description={
        <span id={`meet-${key}-hint`}>
          {room ? t(status(key)) : reasons('in_meeting')}
        </span>
      }
    >
      <Switch
        id={`meet-${key}`}
        aria-describedby={`meet-${key}-hint`}
        checked={settings[key]}
        disabled={busy || !room || !supported[key]}
        onCheckedChange={(value) => void update(key, value)}
      />
    </SettingItemTab>
  ));
}
