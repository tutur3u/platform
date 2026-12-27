import { Accessibility, CalendarClock, PanelRight } from '@tuturuuu/icons/lucide';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { useState } from 'react';
import { Switch } from '@tuturuuu/ui/switch';
import { useI18n } from '../i18n';
import { readPreference, writePreference } from '../preferences';
import { applyReadingPreferences } from '../reading';
import { setRelativeTimes, useRelativeTimes } from '../relative-times';
import { dateText } from '../lib/dates';
import { OPEN_MODES, type OpenMode } from '../lib/record-size';
import { setRecordSize, useRecordSize } from '../record-mode';
import { Setting } from './setting-parts';

/** Rows for a card that holds them with others. */
export function MotionSetting() {
  const { t } = useI18n();
  const [reduced, setReduced] = useState(() => readPreference('lumen.reduceMotion') === 'true');
  return (
    <Setting icon={Accessibility} label={t('settings.reduceMotion')}>
      <Switch aria-label={t('settings.reduceMotion')} checked={reduced} onCheckedChange={next => {
        setReduced(next);
        writePreference('lumen.reduceMotion', String(next));
        applyReadingPreferences();
      }} />
    </Setting>
  );
}

export function DateSetting() {
  const { t, language } = useI18n();
  const relative = useRelativeTimes();
  return (
    <Setting icon={CalendarClock} label={t('settings.relativeTimes')} hint={dateText(Date.now(), language, { relative })}>
      <Switch aria-label={t('settings.relativeTimes')} checked={relative} onCheckedChange={setRelativeTimes} />
    </Setting>
  );
}

export function OpenSetting() {
  const { t } = useI18n();
  const { mode } = useRecordSize();
  return (
    <Setting icon={PanelRight} label={t('record.openIn')}>
      <Select value={mode} onValueChange={(next) => setRecordSize({ mode: next as OpenMode })}>
        <SelectTrigger className="w-56" aria-label={t('record.openIn')}><SelectValue /></SelectTrigger>
        <SelectContent>{OPEN_MODES.map((item) => <SelectItem key={item} value={item}>{t(`record.open.${item}`)}</SelectItem>)}</SelectContent>
      </Select>
    </Setting>
  );
}
