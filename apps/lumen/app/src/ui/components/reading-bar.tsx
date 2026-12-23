import { ChevronDown, CirclePlus, Pause, Play, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@tuturuuu/ui/dropdown-menu';
import { useState } from 'react';
import { voiceLabel } from '../../voice/read-aloud';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { useReadingVoices } from '../read-aloud-api';
import { chosenSpeed, chosenVoice, reader, type Reading, type Speed, SPEEDS, useReading } from '../reader';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './single-line-menu';
import './reading-bar.css';

/** Above the question box while a message is read aloud: pause, speed, voice and stop. */
export function ReadingBar({ compact = false }: { compact?: boolean }) {
  const reading = useReading();
  return reading?.compact === compact ? <Bar reading={reading} /> : null;
}

function Bar({ reading }: { reading: Reading }) {
  const { t, language, errorMessage } = useI18n();
  const voices = useReadingVoices()?.filter((voice) => voice.language === reading.language);
  const [help, setHelp] = useState(false);
  const speed = chosenSpeed();
  const chosen = chosenVoice(reading.language);
  const voice = voices?.find((item) => item.name === chosen) ?? voices?.[0];
  const paused = reading.state === 'paused';
  const toggle = t(paused ? 'reading.resume' : 'reading.pause');
  const times = (value: Speed) => `${value.toLocaleString(language)}×`;
  return (
    <div className="reading-bar" role="group" aria-label={t('reading.bar')}>
      <div className="reading-bar-row">
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={toggle} title={toggle} onClick={() => paused ? reader.resume() : reader.pause()}>
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        </Button>
        <span className="reading-bar-state">
          {t(paused ? 'reading.paused' : reading.state === 'preparing' ? 'reading.preparing' : 'reading.reading')}
          {reading.parts > 1 && <span className="reading-bar-part">{t('reading.part', { n: reading.part + 1, of: reading.parts })}</span>}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="reading-bar-choice tabular-nums" aria-label={t('reading.speedNow', { speed: times(speed) })} title={t('reading.speed')}>{times(speed)}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={String(speed)} onValueChange={(value) => reader.speed(Number(value) as Speed)}>
              {SPEEDS.map((value) => <DropdownMenuRadioItem key={value} value={String(value)}>{times(value)}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {voice && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="reading-bar-choice reading-bar-voice" aria-label={t('reading.voiceNow', { voice: voiceLabel(voice.name) })} title={t('reading.voice')}>
              <span className="truncate">{voiceLabel(voice.name)}</span><ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
            <DropdownMenuRadioGroup value={voice.name} onValueChange={(name) => reader.voice(reading.language, name)}>
              {voices!.map(({ name }) => <DropdownMenuRadioItem key={name} value={name}>{voiceLabel(name)}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setHelp(true)}><CirclePlus />{t('reading.add')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('reading.stop')} title={t('reading.stop')} onClick={() => reader.stop()}><X aria-hidden="true" /></Button>
      </div>
      {reading.error && <p role="alert" className="reading-bar-note">{errorMessage(new ApiError(reading.error))}</p>}
      {(help || reading.noVoice) && <p className="reading-bar-note">{t(reading.language === 'vi' ? 'reading.addVietnamese' : 'reading.addEnglish')}</p>}
    </div>
  );
}
