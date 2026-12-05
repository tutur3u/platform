import { createFileRoute } from '@tanstack/react-router';
import { Upload } from '@tuturuuu/icons';
import { TaskEmptyPage } from '../../../../components/task-empty-page';

export const Route = createFileRoute('/$locale/$wsId/$projectId/add')({
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return (
    <TaskEmptyPage task="add" icon={Upload} actionTask={null} params={params} />
  );
}
