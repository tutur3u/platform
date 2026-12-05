import { createFileRoute } from '@tanstack/react-router';
import { ExploreScreen } from '../../../../components/explore/explore-screen';

export const Route = createFileRoute('/$locale/$wsId/$projectId/explore')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return <ExploreScreen params={params} />;
}
