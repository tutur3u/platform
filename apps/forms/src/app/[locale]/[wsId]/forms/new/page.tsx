import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import {
  canJoinFormRealtime,
  resolveCollaboratorIdentity,
} from '@/features/forms/collaboration/identity';
import { FormStudio } from '@/features/forms/form-studio';
import { listWorkspaceTaskLists } from '@/features/forms/server/submission-actions';
import { getFormsPageContext } from '@/lib/forms-permissions';

interface PageProps {
  params: Promise<{ wsId: string }>;
}

export default async function NewFormPage({ params }: PageProps) {
  await connection();

  const resolvedParams = await params;

  return (
    <WorkspaceWrapper params={Promise.resolve(resolvedParams)}>
      {async ({ wsId }) => {
        const context = await getFormsPageContext(wsId);

        if (!context?.canManageForms) {
          notFound();
        }

        const canRealtime = await canJoinFormRealtime();
        const [collaboratorIdentity, workspaceTaskLists] = await Promise.all([
          resolveCollaboratorIdentity({
            adminClient: context.adminClient,
            user: context.user,
          }),
          listWorkspaceTaskLists(context.adminClient, wsId, {
            canManageProjects: context.canManageProjects,
          }),
        ]);

        return (
          <FormStudio
            currentUser={collaboratorIdentity}
            canRealtime={canRealtime}
            wsId={wsId}
            workspaceSlug={resolvedParams.wsId}
            mode="create"
            canManageProjects={context.canManageProjects}
            workspaceTaskLists={workspaceTaskLists}
          />
        );
      }}
    </WorkspaceWrapper>
  );
}
