import { useState } from 'react';
import { Switch } from '@tuturuuu/ui/switch';
import { useI18n } from '../i18n';
import { readPreference, writePreference } from '../preferences';
import { applyReadingPreferences } from '../reading';
import { SettingsRow, SettingsSection } from './settings-section';

export function ReadingSettings() {
  const { t } = useI18n();
  const [reduced, setReduced] = useState(() => readPreference('lumen.reduceMotion') === 'true');
  return <SettingsSection title={t('settings.motion')}>
    <SettingsRow label={t('settings.reduceMotion')}>
      <Switch aria-label={t('settings.reduceMotion')} checked={reduced} onCheckedChange={next => {
        setReduced(next);
        writePreference('lumen.reduceMotion', String(next));
        applyReadingPreferences();
      }} />
    </SettingsRow>
  </SettingsSection>;
}
