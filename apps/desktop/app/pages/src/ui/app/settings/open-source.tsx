import { ArrowUpRight, Scale } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { NoticesDialog } from '../../components/notices-dialog';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';

export default function OpenSource() {
  const { t } = useI18n();
  return (
    <SettingsColumn>
      <SettingsSection id="licences" title={t('about.notices')}>
        <SettingsRow label={t('appAbout.others')}>
          <NoticesDialog hint={t('appAbout.others')}>
            <Button
              type="button"
              data-slot="button"
              variant="outline"
              size="sm"
              aria-label={t('about.notices')}
            >
              <Scale aria-hidden="true" />
              {t('appAbout.newsOpen')}
            </Button>
          </NoticesDialog>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title={t('openSource.inspiration')}>
        <SettingsRow label="T3 Code" hint={t('openSource.settings')}>
          <Button asChild variant="outline" size="sm">
            <a
              href="https://github.com/pingdotgg/t3code"
              target="_blank"
              rel="noreferrer"
            >
              GitHub
              <ArrowUpRight aria-hidden="true" />
            </a>
          </Button>
        </SettingsRow>
      </SettingsSection>
    </SettingsColumn>
  );
}
