import { RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { MeetRoomController } from '../lib/room-controller';

export function MicrophoneRecovery({
  room,
  disabled = false,
  hasDefaultInput = false,
  onDefaultInput,
}: {
  room: MeetRoomController;
  disabled?: boolean;
  hasDefaultInput?: boolean;
  onDefaultInput?: () => void;
}) {
  const t = useTranslations('meet.call');
  const [busy, setBusy] = useState(false);
  const missing = room.microphoneMissing;
  const label = missing ? 'use_default_microphone' : 'restart_microphone';
  return (
    <SettingItemTab
      layout="compact"
      title={t('restart_microphone')}
      description={t(
        missing ? 'microphone_offline' : 'restart_microphone_hint'
      )}
    >
      <Button
        size="sm"
        variant="outline"
        aria-label={t(label)}
        disabled={
          disabled ||
          busy ||
          (missing ? !hasDefaultInput : !room.media.audioEnabled)
        }
        onClick={async () => {
          setBusy(true);
          try {
            if (missing) {
              await room.useDefaultMicrophone();
              onDefaultInput?.();
            } else {
              const deviceId =
                room.getSelectedDevices().audio ||
                room.localStream?.getAudioTracks()[0]?.getSettings().deviceId ||
                '';
              await room.selectDevice('audio', deviceId);
            }
            room.reconnectMedia();
            toast.success(t('microphone_restarted'));
          } catch {
            toast.error(t('device_change_failed'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <RefreshCw className="size-4" />
        {t(missing ? label : 'restart')}
      </Button>
    </SettingItemTab>
  );
}
