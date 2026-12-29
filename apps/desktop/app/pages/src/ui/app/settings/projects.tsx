import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { lumenQueries } from './lumen-calls';
import { LumenPage, Nothing } from './lumen-page';

/** Settings, Projects. */
export default function Projects() {
  const { t } = useI18n();
  return (
    <LumenPage
      kind="projects"
      query={lumenQueries.projects}
      line={() => t('lumenRows.projects.line')}
    >
      {({ workspaces, opens }) =>
        workspaces.map((workspace) => (
          <SettingsSection
            key={workspace.id}
            id={`projects-${workspace.id}`}
            title={workspace.name}
          >
            {workspace.projects.length === 0 && (
              <Nothing>{t('lumenRows.noProjects')}</Nothing>
            )}
            {workspace.projects.map((project) => (
              <SettingsRow
                key={project.id}
                label={<span className="wrap-anywhere">{project.name}</span>}
              >
                <span className="text-muted-foreground text-sm">
                  {[
                    project.isSample && t('lumenRows.sample'),
                    project.id === opens && t('lumenRows.opens'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </SettingsRow>
            ))}
          </SettingsSection>
        ))
      }
    </LumenPage>
  );
}
