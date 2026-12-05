import { Link } from '@tanstack/react-router';
import type { LucideIcon } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useCopy } from '../i18n';
import { TASK_ROUTES } from '../navigation';
import { ResearchPage } from './shell/research-page';

type TaskWithEmptyState =
  | 'add'
  | 'review'
  | 'explore'
  | 'quality'
  | 'sessions'
  | 'settings';

/**
 * A task page whose data is not wired yet: the shell, the page title, and an
 * honest empty state with the page's one primary action.
 */
export function TaskEmptyPage({
  task,
  icon,
  actionTask,
  params,
}: {
  task: TaskWithEmptyState;
  icon: LucideIcon;
  /** Where the primary action leads; null while its flow is not built. */
  actionTask: keyof typeof TASK_ROUTES | null;
  params: { locale: string; wsId: string; projectId: string };
}) {
  const { m } = useCopy();
  const copy = m[task];
  return (
    <ResearchPage title={copy.title} description={copy.description}>
      <Empty
        dashed
        headingLevel={2}
        icon={icon}
        title={copy.empty_title}
        description={copy.empty_description}
        action={
          actionTask ? (
            <Button asChild>
              <Link to={TASK_ROUTES[actionTask]} params={params}>
                {copy.action}
              </Link>
            </Button>
          ) : (
            <Button disabled>{copy.action}</Button>
          )
        }
      />
    </ResearchPage>
  );
}
