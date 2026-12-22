import { buildWebAccountSettingsUrl } from '@tuturuuu/satellite/account-settings';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { TTR_URL } from '@/constants/common';

/** The name and picture belong to the Tuturuuu account, edited on Web. */
export function EditProfileButton() {
  const t = useTranslations('nova.profile-page');

  return (
    <Button asChild className="gap-2 rounded-full" variant="outline">
      <a href={buildWebAccountSettingsUrl(TTR_URL, 'profile')}>
        {t('edit-profile')}
      </a>
    </Button>
  );
}
