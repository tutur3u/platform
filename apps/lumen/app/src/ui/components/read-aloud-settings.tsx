import { useState } from 'react';
import { voiceLabel, type ReadingLanguage } from '../../voice/read-aloud';
import { useI18n } from '../i18n';
import { useCanRead, useReadingVoices } from '../read-aloud-api';
import { chosenSpeed, chosenVoice, reader, type Speed, SPEEDS } from '../reader';
import { SettingsRow, SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Reading messages aloud with the voices of this Mac. The bar in a chat changes the same choices. */
export function ReadAloudSettings() {
  return useCanRead() ? <Choices /> : null;
}

const VOICES = [
  { language: 'en', label: 'reading.english', add: 'reading.addEnglish' }, { language: 'vi', label: 'reading.vietnamese', add: 'reading.addVietnamese' },
] as const;

function Choices() {
  const { t, language } = useI18n();
  const voices = useReadingVoices();
  const [speed, setSpeed] = useState<Speed>(chosenSpeed);
  const [chosen, setChosen] = useState({ en: chosenVoice('en'), vi: chosenVoice('vi') });
  const choose = (spoken: ReadingLanguage, name: string) => { reader.voice(spoken, name); setChosen((before) => ({ ...before, [spoken]: name })); };
  return (
    <SettingsSection id="read-aloud" title={t('reading.settings')} description={t('reading.settingsHelp')}>
      {VOICES.map((row) => {
        const own = voices?.filter((voice) => voice.language === row.language);
        const value = own?.find((voice) => voice.name === chosen[row.language])?.name ?? own?.[0]?.name;
        return (
          <SettingsRow key={row.language} label={t(row.label)} hint={own && (!own.length ? `${t(row.language === 'vi' ? 'error.voice_read_vi' : 'error.voice_read_en')} ${t(row.add)}` : row.language === 'vi' && t(row.add))}>
            {value && <Select value={value} onValueChange={(name) => choose(row.language, name)}>
              <SelectTrigger className="w-full sm:w-52" aria-label={t(row.label)}><SelectValue /></SelectTrigger>
              <SelectContent>{own!.map(({ name }) => <SelectItem key={name} value={name}>{voiceLabel(name)}</SelectItem>)}</SelectContent>
            </Select>}
          </SettingsRow>
        );
      })}
      <SettingsRow label={t('reading.speed')}>
        <Select value={String(speed)} onValueChange={(value) => { reader.speed(Number(value) as Speed); setSpeed(Number(value) as Speed); }}>
          <SelectTrigger className="w-full sm:w-52" aria-label={t('reading.speed')}><SelectValue /></SelectTrigger>
          <SelectContent>{SPEEDS.map((value) => <SelectItem key={value} value={String(value)}>{`${value.toLocaleString(language)}×`}</SelectItem>)}</SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
