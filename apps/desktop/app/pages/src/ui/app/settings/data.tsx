import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { DataActions } from './data-actions';
import { KEPT, lumenQueries } from './lumen-calls';
import { LumenPage } from './lumen-page';

/** Settings, Data: files for the project, the project as a file, and how long it keeps what. */
export default function Data() {
  const { t } = useI18n();
  return (
    <LumenPage
      query={lumenQueries.data}
      actions={(changing) => (
        <DataActions
          id="data-actions"
          actions={['addFiles', 'export', 'exportAll']}
          changing={changing}
        />
      )}
      line={({ project }) =>
        t('lumenRows.data.line', { project: project.name })
      }
    >
      {({ keeps }) => (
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
      )}
    </LumenPage>
  );
}
