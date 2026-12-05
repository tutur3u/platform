import { createFileRoute } from '@tanstack/react-router';
import { Video } from '@tuturuuu/icons';
import { TaskEmptyPage } from '../../../../components/task-empty-page';

export const Route = createFileRoute('/$locale/$wsId/$projectId/sessions')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return (
    <TaskEmptyPage
      task="sessions"
      icon={Video}
      actionTask={'review'}
      params={params}
    />
  );
}
