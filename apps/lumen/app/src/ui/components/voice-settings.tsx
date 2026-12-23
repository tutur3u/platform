import { useState } from 'react';
import { type VoiceName, VOICES } from '../../voice/types';
import { useI18n } from '../i18n';
import { voiceShown } from '../lib/voice-shown';
import { saveVoicePreferences, voicePreferences } from '../voice-preferences';
import { SettingsRow, SettingsSection } from './settings-section';
import { RecordsSetting } from './voice-records';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** How Talk behaves. Kept in this browser and used from the next talk. */
export const VoiceSettings = () => voiceShown() ? <Settings /> : null;

function Settings() {
  const { t } = useI18n();
  const [values, setValues] = useState(voicePreferences);
  return (
    <SettingsSection id="voice" title={t('voice.talk')} description={t('voice.settingsHelp')}>
      <SettingsRow label={t('voice.voice')}>
        <Select value={values.voice} onValueChange={(voice) => setValues(saveVoicePreferences({ voice: voice as VoiceName }))}>
          <SelectTrigger className="w-full sm:w-52" aria-label={t('voice.voice')}><SelectValue /></SelectTrigger>
          <SelectContent>{VOICES.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
        </Select>
      </SettingsRow>
      <RecordsSetting />
    </SettingsSection>
  );
}
