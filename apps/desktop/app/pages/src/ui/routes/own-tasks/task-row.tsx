import { Flag } from '@tuturuuu/icons/lucide';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n';
import type { List, TaskRow } from './calls';
import { colourOf, isLate } from './rows';
import { dueText } from './words';

const DOTS = {
  blue: 'bg-dynamic-blue',
  green: 'bg-dynamic-green',
  orange: 'bg-dynamic-orange',
  purple: 'bg-dynamic-purple',
  red: 'bg-dynamic-red',
  gray: 'bg-dynamic-gray',
} as const;

/** One line with a box to tick. */
export function Row({
  task,
  list,
  isOpen,
  showsDue,
  now,
  fold,
  partOf,
  isReadOnly,
  onOpen,
  onTick,
}: {
  task: TaskRow;
  /** Left out where its name stands above the rows already. */
  list?: List;
  isOpen: boolean;
  showsDue: boolean;
  now: Date;
  /** What folds out its subtasks. */
  fold?: ReactNode;
  /** Says what it is a part of, where that doesn't stand above it. */
  partOf?: string;
  isReadOnly?: boolean;
  onOpen: () => void;
  onTick: (done: boolean) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const done = task.completed !== null;
  const due = done || showsDue ? dueText(task, i18n, now) : '';
  const { priority } = task;
  return (
    <div
      className={cn(
        'flex min-h-10 items-center gap-3 rounded-md px-2 hover:bg-accent/60',
        isOpen && 'bg-accent'
      )}
    >
      <Checkbox
        checked={done}
        disabled={isReadOnly}
        aria-label={`${t('ownTasks.done')}: ${task.name}`}
        onCheckedChange={(is) => onTick(is === true)}
      />
      <button
        type="button"
        data-task={task.id}
        aria-expanded={isOpen}
        onClick={onOpen}
        className={cn(
          'min-w-0 flex-1 truncate py-2 text-left text-sm',
          done && 'text-muted-foreground line-through'
        )}
      >
        {task.name}
      </button>
      {fold}
      <span className="flex shrink-0 items-center gap-3 text-muted-foreground text-xs">
        {partOf && (
          <span className="hidden max-w-48 truncate sm:block">{partOf}</span>
        )}
        {!done && priority && priority !== 'normal' && (
          <span
            className={cn(
              'flex items-center gap-1',
              priority === 'critical' && 'text-destructive'
            )}
          >
            <Flag aria-hidden="true" className="size-3.5" />
            {t(`ownTasks.priority.${priority}`)}
          </span>
        )}
        {list && (
          <span className="hidden max-w-40 items-center gap-1.5 sm:flex">
            <i
              aria-hidden="true"
              className={cn(
                'size-2 shrink-0 rounded-full',
                DOTS[colourOf(list.colour)]
              )}
            />
            <span className="truncate">{list.name}</span>
          </span>
        )}
        {due && (
          <span
            className={cn(!done && isLate(task, now) && 'text-destructive')}
          >
            {due}
          </span>
        )}
      </span>
    </div>
  );
}
