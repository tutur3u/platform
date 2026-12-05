import { createFileRoute } from '@tanstack/react-router';
import { CircleCheckBig } from '@tuturuuu/icons';
import { TaskEmptyPage } from '../../../../components/task-empty-page';

export const Route = createFileRoute('/$locale/$wsId/$projectId/review')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return (
    <TaskEmptyPage
      task="review"
      icon={CircleCheckBig}
      actionTask={'add'}
      params={params}
    />
  );
}
