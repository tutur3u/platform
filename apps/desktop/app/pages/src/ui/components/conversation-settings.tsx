import { ALargeSmall, AArrowUp, DoorOpen, Eye, History, MessageSquarePlus, Sparkles, Type, UnfoldVertical } from '@tuturuuu/icons/lucide';
import { Switch } from '@tuturuuu/ui/switch';
import { useEffect } from 'react';
import { useI18n } from '../i18n';
import {
  FOLD_HEIGHT, setConversationPreferences, TEXT_SIZES, useConversationPreferences, type LongReplies,
} from './conversation-preferences';
import { ChatChangesSetting } from './chat-changes-setting';
import { MemoryLink } from './learning-settings';
import { OpeningSetting } from './opening-setting';
import { PageSetting } from './page-chip';
import { IconChoices, More, Setting } from './setting-parts';
import { SettingsSection, showPart } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { DictationSettings } from './dictation-settings';
import { ReadAloudSettings } from './read-aloud-settings';
import { VoiceSettings } from './voice-settings';

const SIZE_ICONS = { default: Type, large: AArrowUp };

/** How chats open, read and move in this browser, and how Dictate and Talk behave. */
export function ConversationSettings({ part }: { part?: string }) {
  const { t } = useI18n();
  const preferences = useConversationPreferences();
  useEffect(() => { if (part === 'voice' || part === 'dictation') showPart(part); }, [part]);
  return <>
    <SettingsSection id="conversation" title={t('conversation.settings')} description={t('conversation.settingsHelp')}>
      <Setting icon={DoorOpen} label={t('conversation.opening')}>
        <IconChoices label={t('conversation.opening')} value={preferences.opening} onChange={(opening) => setConversationPreferences({ opening })}
          choices={[{ value: 'new', label: t('conversation.openNew'), icon: MessageSquarePlus }, { value: 'last', label: t('conversation.resume'), icon: History }]} />
      </Setting>
      <Setting icon={ALargeSmall} label={t('conversation.textSize')}>
        <IconChoices label={t('conversation.textSize')} value={preferences.textSize} onChange={(textSize) => setConversationPreferences({ textSize })}
          choices={TEXT_SIZES.map((value) => ({ value, label: t(`conversation.textSize.${value}`), icon: SIZE_ICONS[value] }))} />
      </Setting>
      <Setting icon={UnfoldVertical} label={t('conversation.longReplies')}>
        <Select value={preferences.longReplies} onValueChange={(value) => setConversationPreferences({ longReplies: value as LongReplies })}>
          <SelectTrigger className="w-56" aria-label={t('conversation.longReplies')}><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(FOLD_HEIGHT) as LongReplies[]).map((item) => (
              <SelectItem key={item} value={item}>{t(`conversation.longReplies.${item}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Setting>
      <OpeningSetting />
      <PageSetting />
      <MemoryLink />
      <ChatChangesSetting />
      <More>
        <Setting icon={Sparkles} label={t('conversation.animations')} hint={t('conversation.animationsHint')}>
          <Switch aria-label={t('conversation.animations')} checked={preferences.animations}
            onCheckedChange={(animations) => setConversationPreferences({ animations })} />
        </Setting>
        <Setting icon={Eye} label={t('conversation.viewedTimes')}>
          <Switch aria-label={t('conversation.viewedTimes')} checked={preferences.viewedTimes}
            onCheckedChange={(viewedTimes) => setConversationPreferences({ viewedTimes })} />
        </Setting>
      </More>
    </SettingsSection>
    <DictationSettings />
    <ReadAloudSettings />
    <VoiceSettings />
  </>;
}
