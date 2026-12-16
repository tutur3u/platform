'use client';

import { AppearanceSettings } from '@tuturuuu/ui/custom/settings/appearance-settings';
import { ExperimentalUiSetting } from '@tuturuuu/ui/custom/settings/experimental-ui-setting';
import { ThemeModeSetting } from '@tuturuuu/ui/custom/settings/theme-mode-setting';
import { SettingsField } from '@tuturuuu/ui/custom/settings-field';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useLocale, useTranslations } from 'next-intl';
import { MeetSettingSelect } from '../../call/components/meet-setting-select';
import type { MeetSettingsSurface } from '../surface';

/** Changing the language loads the page again, which would leave the call. */
function CallLanguage() {
  const t = useTranslations();
  const locale = useLocale();
  const name = new Intl.DisplayNames([locale], { type: 'language' });
  return (
    <SettingsField
      label={t('common.language')}
      description={t('meet.settings.language_in_call')}
      controlWidth="sm"
    >
      {(field) => (
        <MeetSettingSelect
          id={field.id}
          ariaDescribedBy={field['aria-describedby']}
          disabled
          options={[{ value: locale, label: name.of(locale) ?? locale }]}
          placeholder={t('common.select-language')}
          value={locale}
          onValueChange={() => undefined}
        />
      )}
    </SettingsField>
  );
}

export function AppearancePage({
  account,
  call,
  canManageVersionBadge,
  sidebar,
}: MeetSettingsSurface) {
  const t = useTranslations('meet.settings');
  // Guests keep their theme on this device; the rest are account settings.
  return call || !account ? (
    <SettingsSection>
      <ThemeModeSetting idPrefix="meet-theme-" />
      {account && <ExperimentalUiSetting />}
      {call && <CallLanguage />}
    </SettingsSection>
  ) : (
    <>
      <AppearanceSettings canManageVersionBadge={canManageVersionBadge} />
      {sidebar && (
        <section aria-label={t('sections.sidebar')}>{sidebar}</section>
      )}
    </>
  );
}
