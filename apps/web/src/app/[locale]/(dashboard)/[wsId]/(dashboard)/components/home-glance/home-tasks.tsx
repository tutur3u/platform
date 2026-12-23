'use client';

import { Checkbox } from '@tuturuuu/ui/checkbox';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { getTasksAppUrlClient } from '@/lib/tasks-app-url-client';
import type { ArtifactRow } from '../mira-artifact-data';
import { useMiraTaskCompletion } from '../use-mira-task-completion';
import { HomeGlanceSection } from './home-glance-section';
import { taskDue } from './home-glance-rows';
import { useHomeGlanceRows } from './use-home-glance';

/** Late tasks come first, so the rest is one click away in Tasks. */
export const HOME_TASK_LIMIT = 7;

function DueLabel({ date, now }: { date?: string; now: Date }) {
  const t = useTranslations('dashboard.home_glance');
  const format = useFormatter();
  const due = taskDue(date, now);
  if (!date || !due) return null;
  return (
    <time
      dateTime={date}
      className={cn(
        'shrink-0 font-medium text-sm',
        due.kind === 'late' ? 'text-dynamic-red' : 'text-muted-foreground'
      )}
    >
      {due.kind === 'late'
        ? due.days > 0
          ? t('late_days', { count: due.days })
          : t('late')
        : due.kind === 'date'
          ? format.dateTime(new Date(date), {
              day: 'numeric',
              month: 'short',
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            })
          : t(due.kind)}
    </time>
  );
}

function TaskRow({
  completing,
  now,
  onComplete,
  task,
}: {
  completing: boolean;
  now: Date;
  onComplete: () => void;
  task: ArtifactRow;
}) {
  const t = useTranslations('dashboard.mira_workspace');
  const locale = useLocale();
  return (
    <li className="flex items-start gap-3 border-t py-2.5 first:border-t-0 first:pt-1">
      <span className="flex h-5 items-center">
        <Checkbox
          aria-label={t('complete_task', { name: task.title })}
          checked={completing}
          disabled={completing || !task.taskWorkspaceId || !task.taskBoardId}
          onCheckedChange={onComplete}
        />
      </span>
      <div className="min-w-0 flex-1">
        {task.path ? (
          <a
            href={getTasksAppUrlClient(`/${locale}${task.path}`)}
            className="block truncate rounded-sm font-semibold text-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {task.title}
          </a>
        ) : (
          <p className="truncate font-semibold text-sm">{task.title}</p>
        )}
        {task.detail && (
          <p className="truncate text-muted-foreground text-xs">
            {task.detail}
          </p>
        )}
      </div>
      <DueLabel date={task.date} now={now} />
    </li>
  );
}

export function HomeTasks({ now, wsId }: { now: Date; wsId: string }) {
  const t = useTranslations('dashboard.home_glance');
  const query = useHomeGlanceRows('tasks', wsId);
  const completion = useMiraTaskCompletion();
  const tasks = query.data ?? [];

  return (
    <HomeGlanceSection
      title={t('open_tasks')}
      href={`/${encodeURIComponent(wsId)}/tasks`}
      loading={query.isPending}
      error={
        query.data
          ? undefined
          : query.denied
            ? t('tasks_denied')
            : query.isError
              ? t('tasks_failed')
              : undefined
      }
      onRetry={query.denied ? undefined : () => void query.refetch()}
      empty={tasks.length === 0 ? t('no_tasks') : undefined}
    >
      <ul>
        {tasks.slice(0, HOME_TASK_LIMIT).map((task) => (
          <TaskRow
            key={task.id}
            completing={completion.pendingIds.has(task.id)}
            now={now}
            onComplete={() => void completion.complete(task)}
            task={task}
          />
        ))}
      </ul>
    </HomeGlanceSection>
  );
}
