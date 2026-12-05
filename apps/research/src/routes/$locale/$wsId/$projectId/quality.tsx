import { createFileRoute } from '@tanstack/react-router';
import { Gauge } from '@tuturuuu/icons';
import { TaskEmptyPage } from '../../../../components/task-empty-page';

export const Route = createFileRoute('/$locale/$wsId/$projectId/quality')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return (
    <TaskEmptyPage
      task="quality"
      icon={Gauge}
      actionTask={'review'}
      params={params}
    />
  );
}
