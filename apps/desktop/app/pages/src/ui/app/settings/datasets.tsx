import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { lumenQueries } from './lumen-calls';
import { LumenPage, Nothing } from './lumen-page';

/** Settings, Datasets. */
export default function Datasets() {
  const { t } = useI18n();
  return (
    <LumenPage
      kind="datasets"
      query={lumenQueries.datasets}
      line={({ project }) =>
        t('lumenRows.datasets.line', { project: project.name })
      }
    >
      {({ datasets }) => (
        <SettingsSection id="datasets-list" title={t('place.datasets')}>
          {datasets.length === 0 && (
            <Nothing>{t('lumenRows.noDatasets')}</Nothing>
          )}
          {datasets.map((dataset) => (
            <SettingsRow
              key={dataset.id}
              label={<span className="wrap-anywhere">{dataset.name}</span>}
              hint={dataset.fields.map(({ label }) => label).join(', ')}
            >
              <span className="text-muted-foreground text-sm tabular-nums">
                {t('lumenRows.records', { n: dataset.count })}
              </span>
            </SettingsRow>
          ))}
        </SettingsSection>
      )}
    </LumenPage>
  );
}
