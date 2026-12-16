'use client';

import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';

/** Stands in for a page that needs an account. */
export function SignInMessage() {
  const t = useTranslations('meet.settings.reasons');
  return (
    <SettingsSection>
      <SettingsSectionMessage>{t('sign_in')}</SettingsSectionMessage>
    </SettingsSection>
  );
}
