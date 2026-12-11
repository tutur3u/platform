'use client';

import { isTaskPriority } from '@tuturuuu/types/primitives/Priority';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { getTaskPriorityMarkClassName } from './task-priority-mark-styles';
import { getPriorityIcon } from '../utils/taskPriorityUtils';
import { priorityLabelKey } from '../utils/task-priority-label-key';

/**
 * The compact priority badge placed in front of a task's title wherever a
 * task is listed, so priority reads before the name. Renders nothing for
 * tasks without a known priority, so loosely typed rows can pass theirs as is.
 */
export function TaskPriorityMark({
  priority,
  className,
}: {
  priority: string | null | undefined;
  className?: string;
}) {
  const t = useTranslations();
  if (!isTaskPriority(priority)) return null;
  const label = t(priorityLabelKey(priority));

  return (
    <span
      aria-label={label}
      className={cn(getTaskPriorityMarkClassName(priority), className)}
      data-testid="task-priority-mark"
      role="img"
      title={label}
    >
      {getPriorityIcon(priority, 'size-2.5')}
    </span>
  );
}
