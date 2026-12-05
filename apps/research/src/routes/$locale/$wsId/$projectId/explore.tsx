import { createFileRoute } from '@tanstack/react-router';
import { Sparkles } from '@tuturuuu/icons';
import { TaskEmptyPage } from '../../../../components/task-empty-page';

export const Route = createFileRoute('/$locale/$wsId/$projectId/explore')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return (
    <TaskEmptyPage
      task="explore"
      icon={Sparkles}
      actionTask={'add'}
      params={params}
    />
  );
}
