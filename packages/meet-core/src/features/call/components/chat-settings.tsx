'use client';
import { MessageSquareText, Sparkles } from '@tuturuuu/icons';
import { effectiveProactiveSettings } from '@tuturuuu/realtime/meet';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import type { MeetRoomController } from '../lib/room-controller';
import { MeetSettingsCard, MeetSettingsToggle } from './meet-settings-card';
import { ProactiveMiraFields } from './proactive-mira-fields';

/** Whether the room stores the proactive Mira options beyond on and off. */
export function roomSupportsProactiveOptions(
  state: Pick<MeetRoomController['state'], 'settingsFeatures'>
) {
  return state.settingsFeatures?.includes('miraProactiveOptions') ?? false;
}

export function ChatSettings({
  room,
  canManage,
}: {
  room: MeetRoomController;
  canManage: boolean;
}) {
  const t = useTranslations('meet.call');
  const options = roomSupportsProactiveOptions(room.state);
  return (
    <>
      <MeetSettingsCard>
        <MeetSettingsToggle
          id="meet-save-chat"
          icon={<MessageSquareText className="size-4" />}
          label={t('save_chat')}
          hint={t('save_chat_hint')}
          checked={room.state.settings.saveChat !== false}
          disabled={!canManage}
          onCheckedChange={(saveChat) => room.updateSettings({ saveChat })}
        />
        {!options && (
          <MeetSettingsToggle
            id="meet-mira-proactive"
            icon={<Sparkles className="size-4" />}
            label={t('mira_proactive')}
            hint={t('mira_proactive_hint')}
            checked={room.state.settings.miraProactive !== false}
            disabled={!canManage}
            onCheckedChange={(miraProactive) =>
              room.updateSettings({ miraProactive })
            }
          />
        )}
      </MeetSettingsCard>
      {options && (
        <SettingsSection title={t('miraProactiveSettings.title')}>
          <ProactiveMiraFields
            values={effectiveProactiveSettings(room.state.settings)}
            disabled={!canManage}
            onChange={(patch) => room.updateSettings(patch)}
          />
        </SettingsSection>
      )}
    </>
  );
}
