import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Switch } from '@tuturuuu/ui/switch';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { askAgain, turnOffline, useAppFacts } from './mac-api';

function Offline({ isOn }: { isOn: boolean }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const turn = useMutation({
    mutationFn: turnOffline,
    onSettled: () => askAgain(client),
  });
  return (
    <SettingsSection id="sync-offline" title={t('storage.offlineMode')}>
      <SettingsRow label={t('storage.offlineHint')}>
        <Switch
          aria-label={t('storage.offlineMode')}
          checked={isOn}
          onCheckedChange={(on) => turn.mutate(on)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/** Settings, Sync: whether the app uses the internet, and what stays here. */
export default function Sync() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  if (!facts) return null;
  return (
    <SettingsColumn hint={t('sync.hint')}>
      <Offline isOn={facts.isOffline === true} />
    </SettingsColumn>
  );
}
