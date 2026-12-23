import { useState } from 'react';
import { LOCAL_SPEECH } from '../../voice/local-catalog';
import { SPOKEN_LANGUAGES, type SpokenLanguage, TRANSCRIPT_STYLES, type TranscriptStyle } from '../../voice/types';
import { useI18n } from '../i18n';
import { chooseMicrophone, chosenMicrophone, idNow, useMicrophones } from '../lib/microphones';
import { voiceShown } from '../lib/voice-shown';
import { saveVoicePreferences, voicePreferences } from '../voice-preferences';
import { DictationModels } from './dictation-models';
import { MicrophoneAccess, MicrophoneTest } from './microphone-test';
import { SettingsRow, SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** What turns speech into text, and how. Kept in this browser and used from the next recording. */
export const DictationSettings = () => voiceShown() ? <Settings /> : null;

function Settings() {
  const { t } = useI18n();
  const [values, setValues] = useState(voicePreferences);
  /** A model, or the microphone alone. One thing at a time, so the microphone is never open twice. */
  const [testing, setTesting] = useState<string>();
  const microphones = useMicrophones();
  return (
    <SettingsSection id="dictation" title={t('dictation.settings')} description={t(LOCAL_SPEECH ? 'dictation.settingsHelp' : 'dictation.settingsHelpCloud')}>
      <DictationModels value={values.dictation} onChange={(dictation) => setValues(saveVoicePreferences({ dictation }))} testing={testing} onTest={setTesting} />
      <MicrophoneChoice list={microphones.list} />
      <MicrophoneTest tested={testing === 'microphone'} onStart={() => setTesting('microphone')}
        onEnd={() => { setTesting((now) => now === 'microphone' ? undefined : now); microphones.look(); }} />
      <SettingsRow label={t('voice.language')} hint={t('voice.languageHint')}>
        <Select value={values.language} onValueChange={(language) => setValues(saveVoicePreferences({ language: language as SpokenLanguage }))}>
          <SelectTrigger className="w-full sm:w-52" aria-label={t('voice.language')}><SelectValue /></SelectTrigger>
          <SelectContent>{SPOKEN_LANGUAGES.map((value) => <SelectItem key={value} value={value}>{t(`voice.language.${value}`)}</SelectItem>)}</SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label={t('voice.style')} hint={t(values.dictation !== 'cloud' && values.style === 'smart' ? 'voice.styleHint.smartLocal' : `voice.styleHint.${values.style}`)}>
        <Select value={values.style} onValueChange={(style) => setValues(saveVoicePreferences({ style: style as TranscriptStyle }))}>
          <SelectTrigger className="w-full sm:w-52" aria-label={t('voice.style')}><SelectValue /></SelectTrigger>
          <SelectContent>{TRANSCRIPT_STYLES.map((value) => <SelectItem key={value} value={value}>{t(`voice.style.${value}`)}</SelectItem>)}</SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label={t('voice.shortcut')} hint={t('voice.shortcutHint')}><kbd className="text-sm">Control+Shift+Space</kbd></SettingsRow>
      {/* Recordings go here: the kept recordings, the space they use and their removal. */}
      <MicrophoneAccess />
    </SettingsSection>
  );
}

const SYSTEM = 'system';
function MicrophoneChoice({ list }: { list: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState(chosenMicrophone);
  const now = idNow(list, chosen);
  const gone = chosen && list.length > 0 && !now;
  const options = chosen && !now ? [...list, chosen] : list;
  return (
    <SettingsRow label={t('dictation.microphone')} hint={gone ? t('dictation.microphoneGone', { name: chosen.name }) : t(list.length ? 'dictation.microphoneHint' : 'dictation.microphoneNames')}>
      <Select value={now ?? chosen?.id ?? SYSTEM} onValueChange={(id) => { chooseMicrophone(options.find((item) => item.id === id)); setChosen(chosenMicrophone()); }}>
        <SelectTrigger className="w-full sm:w-64" aria-label={t('dictation.microphone')}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={SYSTEM}>{t('dictation.microphoneSystem')}</SelectItem>
          {options.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}
