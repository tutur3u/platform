import { useDates } from '../../components/date-text';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { DataActions } from './data-actions';
import { lumenQueries } from './lumen-calls';
import { LumenPage, Nothing } from './lumen-page';

/** Settings, Backups: the copies that this Mac has of the project. */
export default function Backups() {
  const { t, language } = useI18n();
  const dates = useDates();
  const size = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 1,
  });
  return (
    <LumenPage
      query={lumenQueries.backups}
      actions={(changing) => (
        <DataActions
          id="backup-actions"
          actions={['backup']}
          changing={changing}
        />
      )}
      line={({ project }) =>
        t('lumenRows.backups.line', { project: project.name })
      }
    >
      {({ backups }) => (
        <SettingsSection id="data-backups" title={t('lumenRows.backups')}>
          {backups.length === 0 && (
            <Nothing>{t('lumenRows.noBackups')}</Nothing>
          )}
          {backups.map(({ createdAt, size: bytes }) => (
            <SettingsRow
              key={createdAt}
              label={dates.full(createdAt, 'minutes')}
            >
              <span className="text-muted-foreground text-sm tabular-nums">
                {size.format(bytes / 1_000_000)}
              </span>
            </SettingsRow>
          ))}
        </SettingsSection>
      )}
    </LumenPage>
  );
}
