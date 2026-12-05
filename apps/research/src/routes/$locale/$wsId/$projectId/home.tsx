import { createFileRoute } from '@tanstack/react-router';
import { RESEARCH_BASE } from '../../../../../cloudflare/routing';
import { HomeView } from '../../../../components/home/home-view';
import { loadProjectHome, signInRedirect } from '../../../../lib/server-fns';

export const Route = createFileRoute('/$locale/$wsId/$projectId/home')({
  loader: async ({ params }) => {
    const result = await loadProjectHome({
      data: { wsId: params.wsId, projectId: params.projectId },
    });
    if (result.kind === 'signed-out')
      signInRedirect(
        `${RESEARCH_BASE}/${params.locale}/${params.wsId}/${params.projectId}/home`
      );
    return result.home;
  },
  component: Home,
});

function Home() {
  const home = Route.useLoaderData();
  const params = Route.useParams();
  return <HomeView home={home} params={params} />;
}
