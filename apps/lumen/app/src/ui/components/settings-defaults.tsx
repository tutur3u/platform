import { useQuery } from '@tanstack/react-query';
import { ScrollText } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useI18n } from '../i18n';
import { settingsQuery, useSaveSettings } from '../settings-api';
import { Setting } from './setting-parts';
import { SettingsSection } from './settings-section';

/** Log detail. Telemetry is a sentence, because there is nothing to switch on. */
export function PrivacySection() {
  const { t, errorMessage } = useI18n();
  const settings = useQuery(settingsQuery);
  const save = useSaveSettings();
  const values = settings.data?.values;
  const update = async (change: Parameters<typeof save.mutateAsync>[0]) => {
    try {
      await save.mutateAsync(change);
      toast.success(t('settings.saved'));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  if (!values) return null;
  return (
    <SettingsSection id="privacy" title={t('settings.privacy')} description={`${t('settings.telemetryHint')} ${t('settings.sentHint')}`}>
      <Setting icon={ScrollText} label={t('settings.verbose')} hint={t('settings.verboseHint')}>
        <Switch
          aria-label={t('settings.verbose')}
          checked={values['logs.verbose'] === true}
          onCheckedChange={(checked) => void update({ 'logs.verbose': checked })}
        />
      </Setting>
    </SettingsSection>
  );
}
