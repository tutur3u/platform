import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { resolveAnswerLocale } from '@/features/forms/answer-locale';
import {
  canJoinFormRealtime,
  resolveCollaboratorIdentity,
} from '@/features/forms/collaboration/identity';
import { FormStudio } from '@/features/forms/form-studio';
import {
  fetchFormDefinition,
  getFormAnalytics,
  listFormResponses,
} from '@/features/forms/server';
import { listWorkspaceTaskLists } from '@/features/forms/server/submission-actions';
import { getFormsPageContext } from '@/lib/forms-permissions';

interface PageProps {
  params: Promise<{ wsId: string; formId: string }>;
  searchParams: Promise<{
    q?: string;
    page?: string;
    pageSize?: string;
    responsesPage?: string;
    responsesPageSize?: string;
  }>;
}

export default async function FormDetailPage({
  params,
  searchParams,
}: PageProps) {
  await connection();

  const resolvedParams = await params;
  const resolvedSearchParams = await searchParams;

  return (
    <WorkspaceWrapper params={Promise.resolve(resolvedParams)}>
      {async ({ wsId }) => {
        const context = await getFormsPageContext(wsId);

        if (!context) {
          notFound();
        }

        const canRealtime = await canJoinFormRealtime();
        const collaboratorIdentity = await resolveCollaboratorIdentity({
          adminClient: context.adminClient,
          user: context.user,
        });

        const { adminClient, canManageForms, canViewAnalytics } = context;

        if (!canManageForms && !canViewAnalytics) {
          notFound();
        }

        const form = await fetchFormDefinition(
          adminClient,
          resolvedParams.formId
        );

        if (!form || form.wsId !== wsId) {
          notFound();
        }

        const responsesPage = Number(
          resolvedSearchParams.responsesPage ?? resolvedSearchParams.page ?? '1'
        );
        const responsesPageSize = Number(
          resolvedSearchParams.responsesPageSize ??
            resolvedSearchParams.pageSize ??
            '10'
        );

        const requestHeaders = await headers();
        const [responses, analytics, workspaceTaskLists] = await Promise.all([
          listFormResponses(adminClient, form, {
            query: resolvedSearchParams.q,
            page: responsesPage,
            pageSize: responsesPageSize,
            locale: resolveAnswerLocale(requestHeaders),
          }),
          getFormAnalytics(adminClient, form),
          listWorkspaceTaskLists(adminClient, wsId, {
            canManageProjects:
              context.canManageForms && context.canManageProjects,
          }),
        ]);

        return (
          <FormStudio
            currentUser={collaboratorIdentity}
            canRealtime={canRealtime}
            wsId={wsId}
            workspaceSlug={resolvedParams.wsId}
            mode="edit"
            canManageForms={!!canManageForms}
            canManageProjects={context.canManageProjects}
            initialForm={form}
            initialResponses={responses.records}
            initialResponsesPage={responsesPage}
            initialResponsesPageSize={responsesPageSize}
            initialResponsesTotal={responses.total}
            initialResponsesSummary={responses.summary}
            initialQuestionAnalytics={responses.questionAnalytics}
            initialAnalytics={analytics}
            workspaceTaskLists={workspaceTaskLists}
          />
        );
      }}
    </WorkspaceWrapper>
  );
}
