import { createFileRoute } from '@tanstack/react-router';
import { ReviewScreen } from '../../../../components/review/review-screen';

export const Route = createFileRoute('/$locale/$wsId/$projectId/review')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return <ReviewScreen params={params} />;
}
