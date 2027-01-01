import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Scale } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useMemo } from 'react';
import { engineIn } from '../../../../../src/shared/libraries';
import { noticesQuery } from '../../components/notices';
import { NoticesDialog } from '../../components/notices-dialog';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { useAppFacts } from './mac-api';
import { SourceNotice } from './source-notice';

export default function OpenSource() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  const known = facts && !Array.isArray(facts) ? facts : null;
  // Settings builds its pages ahead of time. This waits until the page is open.
  const list = useQuery(noticesQuery).data;
  const engine = useMemo(() => (list ? engineIn(list) : null), [list]);
  return (
    <SettingsColumn>
      <SettingsSection id="licences" title={t('appAbout.source')}>
        <SettingsRow label={t('about.notices')} hint={t('appAbout.others')}>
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
        <SourceNotice facts={known} engine={engine} />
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
