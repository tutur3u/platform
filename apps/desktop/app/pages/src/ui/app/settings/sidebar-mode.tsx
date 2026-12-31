import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsRow } from '../../components/settings-section';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { askAgain, foldSidebar, useAppFacts } from './mac-api';

/** The sidebar of the window behind Settings: with its names, or only its icons. */
export function SidebarMode() {
  const { t } = useI18n();
  const client = useQueryClient();
  const facts = useAppFacts().data;
  const { mutate } = useMutation({
    mutationFn: foldSidebar,
    onSettled: () => askAgain(client),
  });
  if (!facts) return null;
  return (
    <SettingsRow label={t('appearance.sidebarMode')}>
      <ViewSwitch
        label={t('appearance.sidebarMode')}
        value={facts.isFolded ? 'folded' : 'open'}
        onChange={(mode) => mutate(mode === 'folded')}
        options={[
          { value: 'open', label: t('appearance.sidebarOpen') },
          { value: 'folded', label: t('appearance.sidebarFolded') },
        ]}
      />
    </SettingsRow>
  );
}
