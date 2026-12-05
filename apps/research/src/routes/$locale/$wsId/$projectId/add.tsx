import { createFileRoute } from '@tanstack/react-router';
import { AddScreen } from '../../../../components/add/add-screen';

export const Route = createFileRoute('/$locale/$wsId/$projectId/add')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return <AddScreen params={params} />;
}
