'use client';

import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import {
  createWorkspaceLabel,
  createWorkspaceTaskProject,
} from '@tuturuuu/internal-api/tasks';
import { toast } from '@tuturuuu/ui/sonner';
import type { WorkspaceLabel } from '@tuturuuu/utils/task-helper';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { getRandomLabelColor } from '../../../../utils/label-colors';
import { TaskNewLabelDialog } from '../../task-dialogs/TaskNewLabelDialog';
import { TaskNewProjectDialog } from '../../task-dialogs/TaskNewProjectDialog';
import type { WorkspaceProject } from './bulk-operation-types';
import { getInternalApiOptions } from './bulk-operation-utils';

interface BulkCreateResourceOptions {
  workspaceId: string;
  bulkAddLabel: (labelId: string, created: WorkspaceLabel) => Promise<void>;
  bulkAddProject: (
    projectId: string,
    created: WorkspaceProject
  ) => Promise<void>;
}

/** Creates a label or project and adds it to the selected tasks. */
export function useBulkCreateResourceDialogs({
  workspaceId,
  bulkAddLabel,
  bulkAddProject,
}: BulkCreateResourceOptions) {
  const t = useTranslations('common');
  const tErrors = useTranslations('ws-tasks.errors');
  const queryClient = useQueryClient();
  const [openDialog, setOpenDialog] = useState<'label' | 'project' | null>(
    null
  );
  const [creating, setCreating] = useState(false);
  // State updates too late to stop the second click of a double click.
  const creatingRef = useRef(false);
  const [labelName, setLabelName] = useState('');
  const [labelColor, setLabelColor] = useState(() => getRandomLabelColor());
  const [projectName, setProjectName] = useState('');

  async function addToCachedList<T extends { id: string }>(
    queryKey: QueryKey,
    created: T
  ) {
    // A list requested before the creation would drop the new item again.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<T[]>(queryKey, (old) =>
      old && !old.some((item) => item.id === created.id)
        ? [created, ...old]
        : old
    );
    void queryClient.invalidateQueries({ queryKey });
  }

  async function createAndApply<T extends { id: string }>({
    create,
    failedMessage,
    onCreated,
    queryKey,
    apply,
  }: {
    create: () => Promise<T>;
    failedMessage: string;
    onCreated: () => void;
    queryKey: QueryKey;
    apply: (created: T) => Promise<void>;
  }) {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);

    let created: T;
    try {
      created = await create();
    } catch (error) {
      console.error('Bulk create failed', error);
      toast.error(failedMessage);
      return;
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }

    onCreated();
    setOpenDialog(null);
    await addToCachedList(queryKey, created);
    try {
      await apply(created);
    } catch {
      // The bulk operation has already shown its own error.
    }
  }

  const createLabel = () => {
    const name = labelName.trim();
    if (!name) return;
    void createAndApply<WorkspaceLabel>({
      create: () =>
        createWorkspaceLabel(
          workspaceId,
          { name, color: labelColor },
          getInternalApiOptions()
        ),
      failedMessage: tErrors('failed_create_label'),
      onCreated: () => {
        setLabelName('');
        setLabelColor((previous) => getRandomLabelColor(previous));
        // Task menus and dialogs keep the same labels under another key.
        void queryClient.invalidateQueries({
          queryKey: ['workspace-labels', workspaceId],
        });
      },
      queryKey: ['workspace_task_labels', workspaceId],
      apply: (label) => bulkAddLabel(label.id, label),
    });
  };

  const createProject = () => {
    const name = projectName.trim();
    if (!name) return;
    void createAndApply<WorkspaceProject>({
      create: async () => {
        const project = await createWorkspaceTaskProject(
          workspaceId,
          { name },
          getInternalApiOptions()
        );
        return { ...project, status: project.status ?? null };
      },
      failedMessage: tErrors('failed_create_project'),
      onCreated: () => setProjectName(''),
      queryKey: ['task_projects', workspaceId],
      apply: (project) => bulkAddProject(project.id, project),
    });
  };

  const handleOpenChange = (open: boolean) => {
    if (!open && !creatingRef.current) setOpenDialog(null);
  };

  return {
    openLabelDialog: () => setOpenDialog('label'),
    openProjectDialog: () => setOpenDialog('project'),
    dialogs: (
      <>
        {openDialog === 'label' && (
          <TaskNewLabelDialog
            open
            newLabelName={labelName}
            newLabelColor={labelColor}
            creatingLabel={creating}
            onNameChange={setLabelName}
            onColorChange={setLabelColor}
            onOpenChange={handleOpenChange}
            onConfirm={createLabel}
            translations={{
              create_new_label: t('create_new_label'),
              create_new_label_description: t('create_new_label_description'),
              label_name: t('label_name'),
              color: t('color'),
              preview: t('preview'),
              cancel: t('cancel'),
              creating: t('creating'),
              create_label: t('create_label'),
              randomize_color: t('randomize_color'),
            }}
          />
        )}
        {openDialog === 'project' && (
          <TaskNewProjectDialog
            open
            newProjectName={projectName}
            creatingProject={creating}
            onNameChange={setProjectName}
            onOpenChange={handleOpenChange}
            onConfirm={createProject}
            translations={{
              create_new_project: t('create_new_project'),
              create_new_project_description: t(
                'create_new_project_description'
              ),
              project_name: t('project_name'),
              cancel: t('cancel'),
              creating: t('creating'),
              create_project: t('create_project'),
            }}
          />
        )}
      </>
    ),
  };
}
