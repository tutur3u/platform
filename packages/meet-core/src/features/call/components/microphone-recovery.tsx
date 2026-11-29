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
}: {
  room: MeetRoomController;
  disabled?: boolean;
}) {
  const t = useTranslations('meet.call');
  const [busy, setBusy] = useState(false);
  return (
    <SettingItemTab
      layout="compact"
      title={t('restart_microphone')}
      description={t('restart_microphone_hint')}
    >
      <Button
        size="sm"
        variant="outline"
        aria-label={t('restart_microphone')}
        disabled={disabled || busy || !room.media.audioEnabled}
        onClick={async () => {
          setBusy(true);
          try {
            await room.selectDevice('audio', room.getSelectedDevices().audio);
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
        {t('restart')}
      </Button>
    </SettingItemTab>
  );
}
