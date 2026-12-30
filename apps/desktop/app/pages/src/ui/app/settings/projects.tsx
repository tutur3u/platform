import { Ellipsis, Pencil, Plus, Trash2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { useDates } from '../../components/date-text';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';
import { type LumenProjects, lumenQueries } from './lumen-calls';
import type { LumenChanging } from './lumen-change';
import { LumenPage, Nothing } from './lumen-page';
import { NameForm } from './name-form';

type Workspace = LumenProjects['workspaces'][number];
const NAME_LENGTH = 72;

function ProjectRow({
  project,
  isInUse,
  changing: { isBusy, change },
}: {
  project: Workspace['projects'][number];
  isInUse: boolean;
  changing: LumenChanging;
}) {
  const { t } = useI18n();
  const [isNaming, setIsNaming] = useState(false);
  const { id, name, isSample } = project;
  return (
    <SettingsRow
      label={<span className="wrap-anywhere">{name}</span>}
      hint={
        isNaming ? (
          <NameForm
            label={t('lumenRows.project.name')}
            example={t('lumenRows.project.example')}
            first={name}
            most={NAME_LENGTH}
            save={t('lumenRows.project.save')}
            isBusy={isBusy}
            onCancel={() => setIsNaming(false)}
            onSave={(next) =>
              void change(
                'projects.rename',
                { id, name: next },
                { done: 'lumenRows.done.renamed' }
              ).then((isDone) => isDone && setIsNaming(false))
            }
          />
        ) : (
          isSample && t('lumenRows.sample')
        )
      }
    >
      {isInUse ? (
        <Badge variant="outline">{t('lumenRows.opens')}</Badge>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isBusy}
          aria-label={t('lumenRows.project.openOne', { name })}
          onClick={() =>
            void change(
              'projects.open',
              { id },
              { done: 'lumenRows.done.opened' }
            )
          }
        >
          {t('lumenRows.project.open')}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={isBusy}
            aria-label={t('lumenRows.project.actions', { name })}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setIsNaming(true)}>
            <Pencil aria-hidden="true" />
            {t('lumenRows.project.rename')}
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() =>
              void change(
                'projects.delete',
                { id },
                { done: 'lumenRows.done.deleted' }
              )
            }
          >
            <Trash2 aria-hidden="true" />
            {t('lumenRows.project.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsRow>
  );
}

function WorkspaceProjects({
  workspace,
  opens,
  changing,
}: {
  workspace: Workspace;
  opens: string | null;
  changing: LumenChanging;
}) {
  const { t } = useI18n();
  const [isAdding, setIsAdding] = useState(false);
  const { isBusy, change } = changing;
  return (
    <SettingsSection
      id={`projects-${workspace.id}`}
      title={workspace.name}
      action={
        !isAdding && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            aria-label={t('lumenRows.project.newIn', {
              workspace: workspace.name,
            })}
            onClick={() => setIsAdding(true)}
          >
            <Plus aria-hidden="true" />
            {t('lumenRows.project.new')}
          </Button>
        )
      }
    >
      {isAdding && (
        <div className="p-4 pt-2 md:px-5">
          <NameForm
            label={t('lumenRows.project.name')}
            example={t('lumenRows.project.example')}
            first=""
            most={NAME_LENGTH}
            save={t('lumenRows.project.create')}
            isBusy={isBusy}
            onCancel={() => setIsAdding(false)}
            onSave={(name) =>
              void change(
                'projects.create',
                { workspace: workspace.id, name },
                { done: 'lumenRows.done.created' }
              ).then((isDone) => isDone && setIsAdding(false))
            }
          />
        </div>
      )}
      {workspace.projects.length === 0 && !isAdding && (
        <Nothing>{t('lumenRows.noProjects')}</Nothing>
      )}
      {workspace.projects.map((project) => (
        <ProjectRow
          key={project.id}
          project={project}
          isInUse={project.id === opens}
          changing={changing}
        />
      ))}
    </SettingsSection>
  );
}

function DeletedProjects({
  deleted,
  changing: { isBusy, change },
}: {
  deleted: LumenProjects['deleted'];
  changing: LumenChanging;
}) {
  const { t } = useI18n();
  const dates = useDates();
  if (deleted.length === 0) return null;
  return (
    <SettingsSection
      id="projects-deleted"
      title={t('lumenRows.project.deleted')}
    >
      {deleted.map(({ id, name, workspace, until }) => (
        <SettingsRow
          key={id}
          label={<span className="wrap-anywhere">{name}</span>}
          hint={
            until === null
              ? t('lumenRows.project.always', { workspace })
              : t('lumenRows.project.until', {
                  workspace,
                  date: dates.exact(until, 'minutes'),
                })
          }
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            aria-label={t('lumenRows.project.restoreOne', { name })}
            onClick={() =>
              void change(
                'projects.restore',
                { id },
                { done: 'lumenRows.done.restored' }
              )
            }
          >
            {t('lumenRows.project.restore')}
          </Button>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}

/** Settings, Projects. The app asks before it deletes one, over the window. */
export default function Projects() {
  const { t } = useI18n();
  return (
    <LumenPage
      kind="projects"
      query={lumenQueries.projects}
      line={() => t('lumenRows.projects.line')}
    >
      {({ workspaces, opens, deleted }, changing) => (
        <>
          {workspaces.map((workspace) => (
            <WorkspaceProjects
              key={workspace.id}
              workspace={workspace}
              opens={opens}
              changing={changing}
            />
          ))}
          <DeletedProjects deleted={deleted} changing={changing} />
        </>
      )}
    </LumenPage>
  );
}
