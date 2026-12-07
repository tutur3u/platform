'use client';
import { EyeOff, MessageSquareText, Sparkles } from '@tuturuuu/icons';
import {
  effectiveProactiveSettings,
  hidesEarlierChat,
} from '@tuturuuu/realtime/meet';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import type { MeetRoomController } from '../lib/room-controller';
import { useScenarioGuardrails } from '../scenario-room/scenario-room-context';
import { ClearChatSetting } from './clear-chat-setting';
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
  isRoomAdmin = canManage,
}: {
  room: MeetRoomController;
  canManage: boolean;
  /** The host or a co-host; only they may clear the chat. */
  isRoomAdmin?: boolean;
}) {
  const t = useTranslations('meet.call');
  // Scenario rooms refuse proactive Mira, so they show why instead of the toggles.
  const scenario = useScenarioGuardrails();
  const options = !scenario && roomSupportsProactiveOptions(room.state);
  const chatHistory =
    room.state.settingsFeatures?.includes('chatHistory') ?? false;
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
        {chatHistory && (
          <MeetSettingsToggle
            id="meet-hide-earlier-chat"
            icon={<EyeOff className="size-4" />}
            label={t('hide_earlier_chat')}
            hint={t('hide_earlier_chat_hint')}
            checked={hidesEarlierChat(room.state.settings)}
            disabled={!canManage}
            onCheckedChange={(hideEarlierChat) =>
              room.updateSettings({ hideEarlierChat })
            }
          />
        )}
        {scenario && (
          <p className="text-muted-foreground text-sm">
            {t('mira_proactive_scenario_off')}
          </p>
        )}
        {!scenario && !options && (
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
      {chatHistory && isRoomAdmin && <ClearChatSetting room={room} />}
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
