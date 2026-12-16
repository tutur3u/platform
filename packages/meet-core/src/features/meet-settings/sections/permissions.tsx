'use client';

import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { SwitchSetting } from '../setting-rows';

export function PermissionSettings() {
  const t = useTranslations('meet.settings');
  return (
    <SettingsSection title={t('sections.media')}>
      <SwitchSetting setting="micsLocked" />
      <SwitchSetting setting="camerasLocked" />
      <SwitchSetting setting="screensLocked" />
      <SwitchSetting
        setting="transport"
        on={(value) => value === 'presence'}
        patch={(checked) => ({ transport: checked ? 'presence' : 'media' })}
      />
    </SettingsSection>
  );
}
