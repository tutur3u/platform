import { useState } from 'react';
import { SPOKEN_LANGUAGES, TRANSCRIPT_STYLES, VOICES } from '../../voice/types';
import { useI18n } from '../i18n';
import { voiceShown } from '../lib/voice-shown';
import { saveVoicePreferences, type VoicePreferences, voicePreferences } from '../voice-preferences';
import { SettingsRow, SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** How Dictate and Talk behave. Kept in this browser and used from the next recording or talk. */
export const VoiceSettings = () => voiceShown() ? <Settings /> : null;

function Settings() {
  const { t } = useI18n();
  const [values, setValues] = useState(voicePreferences);
  const choice = <K extends keyof VoicePreferences>(key: K, label: string, options: readonly VoicePreferences[K][], name: (value: VoicePreferences[K]) => string) => (
    <Select value={values[key]} onValueChange={(value) => setValues(saveVoicePreferences({ [key]: value }))}>
      <SelectTrigger className="w-full sm:w-52" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((value) => <SelectItem key={value} value={value}>{name(value)}</SelectItem>)}</SelectContent>
    </Select>
  );
  return (
    <SettingsSection id="voice" title={t('voice.settings')} description={t('voice.settingsHelp')}>
      <SettingsRow label={t('voice.language')} hint={t('voice.languageHint')}>
        {choice('language', t('voice.language'), SPOKEN_LANGUAGES, (value) => t(`voice.language.${value}`))}
      </SettingsRow>
      <SettingsRow label={t('voice.style')} hint={t(`voice.styleHint.${values.style}`)}>
        {choice('style', t('voice.style'), TRANSCRIPT_STYLES, (value) => t(`voice.style.${value}`))}
      </SettingsRow>
      <SettingsRow label={t('voice.voice')}>
        {choice('voice', t('voice.voice'), VOICES, (value) => value)}
      </SettingsRow>
    </SettingsSection>
  );
}
