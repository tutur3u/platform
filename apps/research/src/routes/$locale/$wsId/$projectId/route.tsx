import { createFileRoute, Outlet } from '@tanstack/react-router';
import { RESEARCH_BASE } from '../../../../../cloudflare/routing';
import { ProjectShell } from '../../../../components/shell/project-shell';
import { ResearchDataProvider } from '../../../../lib/ports/provider';
import { loadProject, signInRedirect } from '../../../../lib/server-fns';

export const Route = createFileRoute('/$locale/$wsId/$projectId')({
  loader: async ({ params }) => {
    const result = await loadProject({
      data: { wsId: params.wsId, projectId: params.projectId },
    });
    if (result.kind === 'signed-out')
      signInRedirect(
        `${RESEARCH_BASE}/${params.locale}/${params.wsId}/${params.projectId}`
      );
    return { project: result.project, reviewCount: result.reviewCount };
  },
  component: ProjectLayout,
});

function ProjectLayout() {
  const { project, reviewCount } = Route.useLoaderData();
  const params = Route.useParams();
  return (
    <ResearchDataProvider key={params.projectId}>
      <ProjectShell
        params={params}
        projectName={project.name}
        reviewCount={reviewCount}
      >
        <Outlet />
      </ProjectShell>
    </ResearchDataProvider>
  );
}
