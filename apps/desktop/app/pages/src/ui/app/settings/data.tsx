import { useDates } from '../../components/date-text';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { DataActions } from './data-actions';
import { KEPT, lumenQueries } from './lumen-calls';
import { LumenPage, Nothing } from './lumen-page';

/** Settings, Data and backup. */
export default function Data() {
  const { t, language } = useI18n();
  const dates = useDates();
  const size = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 1,
  });
  return (
    <LumenPage
      kind="data"
      query={lumenQueries.data}
      actions={(changing) => <DataActions {...changing} />}
      line={({ project }) =>
        t('lumenRows.data.line', { project: project.name })
      }
    >
      {({ backups, keeps }) => (
        <>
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
          <SettingsSection id="data-keeps" title={t('lumenRows.keeps')}>
            {keeps
              .filter(({ what }) => KEPT.includes(what))
              .map(({ what, keep }) => (
                <SettingsRow key={what} label={t(`lumenRows.keep.${what}`)}>
                  <span className="text-muted-foreground text-sm">
                    {keep === 'forever'
                      ? t('lumenRows.forever')
                      : t('lumenRows.days', { n: keep })}
                  </span>
                </SettingsRow>
              ))}
          </SettingsSection>
        </>
      )}
    </LumenPage>
  );
}
