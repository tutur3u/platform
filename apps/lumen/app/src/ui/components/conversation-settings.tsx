import { Switch } from '@tuturuuu/ui/switch';
import { useI18n } from '../i18n';
import {
  FOLD_HEIGHT, setConversationPreferences, TEXT_SIZES, useConversationPreferences, type LongReplies, type TextSize,
} from './conversation-preferences';
import { SettingsRow, SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** How conversations read and move in this browser. */
export function ConversationSettings() {
  const { t } = useI18n();
  const preferences = useConversationPreferences();
  return (
    <SettingsSection id="conversation" title={t('conversation.settings')} description={t('conversation.settingsHelp')}>
      <SettingsRow label={t('conversation.opening')}>
        <Select value={preferences.opening} onValueChange={(value) => setConversationPreferences({ opening: value === 'last' ? 'last' : 'new' })}>
          <SelectTrigger className="w-48" aria-label={t('conversation.opening')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="new">{t('chat.new')}</SelectItem>
            <SelectItem value="last">{t('conversation.resume')}</SelectItem>
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label={t('conversation.longReplies')} hint={t('conversation.longRepliesHint')}>
        <Select value={preferences.longReplies} onValueChange={(value) => setConversationPreferences({ longReplies: value as LongReplies })}>
          <SelectTrigger className="w-44" aria-label={t('conversation.longReplies')}><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(FOLD_HEIGHT) as LongReplies[]).map((item) => (
              <SelectItem key={item} value={item}>{t(`conversation.longReplies.${item}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label={t('conversation.textSize')}>
        <Select value={preferences.textSize} onValueChange={(value) => setConversationPreferences({ textSize: value as TextSize })}>
          <SelectTrigger className="w-44" aria-label={t('conversation.textSize')}><SelectValue /></SelectTrigger>
          <SelectContent>
            {TEXT_SIZES.map((item) => <SelectItem key={item} value={item}>{t(`conversation.textSize.${item}`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label={t('conversation.animations')} hint={t('conversation.animationsHint')}>
        <Switch aria-label={t('conversation.animations')} checked={preferences.animations}
          onCheckedChange={(animations) => setConversationPreferences({ animations })} />
      </SettingsRow>
      <SettingsRow label={t('conversation.viewedTimes')} hint={t('conversation.viewedTimesHint')}>
        <Switch aria-label={t('conversation.viewedTimes')} checked={preferences.viewedTimes}
          onCheckedChange={(viewedTimes) => setConversationPreferences({ viewedTimes })} />
      </SettingsRow>
    </SettingsSection>
  );
}
