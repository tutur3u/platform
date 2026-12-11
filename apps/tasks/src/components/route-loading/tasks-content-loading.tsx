'use client';

import { TaskBoardLoadingState } from '@tuturuuu/tasks-ui/tu-do/shared/task-board-loading-state';
import {
  LoadingRegion,
  Skeleton,
  SkeletonCard,
  SkeletonList,
} from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { type TasksLoadingShape, tasksLoadingShape } from './loading-shape';

const CALENDAR_CELLS = Array.from({ length: 35 }, (_, index) => index);

function CalendarSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-[calc(100dvh-2rem)] flex-col gap-2"
      data-testid="tasks-calendar-skeleton"
    >
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-8 w-48" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-8" />
          <Skeleton className="h-8 w-8" />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 gap-1">
        {CALENDAR_CELLS.map((cell) => (
          <Skeleton className="h-full min-h-16" key={cell} />
        ))}
      </div>
    </div>
  );
}

/**
 * The placeholder for one Tasks page, without the workspace shell. `root`
 * places a board under the shell's content padding, as the board page does.
 */
export function TasksContentSkeleton({
  shape,
  root = true,
}: {
  shape: TasksLoadingShape;
  root?: boolean;
}) {
  switch (shape) {
    case 'board':
      return <TaskBoardLoadingState root={root} showHeader />;
    case 'composer':
      return <SkeletonCard lines={4} />;
    case 'calendar':
      return <CalendarSkeleton />;
    case 'list':
      return <SkeletonList rows={6} withTrailing />;
  }
}

/**
 * The content-region loading state for the page at `pathname` (app-relative).
 * The workspace shell around it stays mounted; only screen readers get the
 * loading label.
 */
export function TasksContentLoading({ pathname }: { pathname: string }) {
  const t = useTranslations('common');
  const shape = tasksLoadingShape(pathname);
  return (
    <div aria-busy="true" data-loading-shape={shape}>
      <LoadingRegion srLabel={t('loading')}>
        <TasksContentSkeleton shape={shape} />
      </LoadingRegion>
    </div>
  );
}
