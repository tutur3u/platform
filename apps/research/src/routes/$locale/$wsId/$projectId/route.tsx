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
    return { project: result.project };
  },
  component: ProjectLayout,
});

function ProjectLayout() {
  const { project } = Route.useLoaderData();
  const params = Route.useParams();
  return (
    <ResearchDataProvider key={params.projectId}>
      <ProjectShell params={params} projectName={project.name}>
        <Outlet />
      </ProjectShell>
    </ResearchDataProvider>
  );
}
