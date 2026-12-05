import type { SupportedColor } from '@tuturuuu/types/primitives/SupportedColors';
import type { Task } from '@tuturuuu/types/primitives/Task';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { isTaskBoardTerminalStatus } from '@tuturuuu/utils/task-list-status';
import { type MouseEvent, memo } from 'react';
import {
  getTaskCardCheckboxToneClasses,
  TASK_CARD_OVERDUE_CHECKBOX_TONE_CLASSES,
} from './task-card-checkbox-style';

interface TaskCardCheckboxProps {
  task: Task;
  taskList?: TaskList;
  isLoading: boolean;
  nowMs: number | null;
  onToggle: (checked: boolean) => void;
  tooltipLabel: string;
}

export const TaskCardCheckbox = memo(function TaskCardCheckbox({
  task,
  taskList,
  isLoading,
  nowMs,
  onToggle,
  tooltipLabel,
}: TaskCardCheckboxProps) {
  const taskIsOverdue =
    nowMs !== null &&
    !!task.end_date &&
    new Date(task.end_date).getTime() < nowMs;
  const isInTerminalList = isTaskBoardTerminalStatus(taskList?.status);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Checkbox
          aria-label={tooltipLabel}
          checked={isInTerminalList}
          className={cn(
            'h-4 w-4 flex-none rounded-full transition-all duration-200',
            'data-[state=checked]:border-dynamic-green/70 data-[state=checked]:bg-dynamic-green/70',
            'hover:scale-110 hover:border-primary/50',
            getTaskCardCheckboxToneClasses(taskList?.color as SupportedColor),
            taskIsOverdue &&
              !task.closed_at &&
              !isInTerminalList &&
              TASK_CARD_OVERDUE_CHECKBOX_TONE_CLASSES
          )}
          disabled={isLoading}
          onCheckedChange={onToggle}
          onClick={(event: MouseEvent<HTMLButtonElement>) =>
            event.stopPropagation()
          }
        />
      </TooltipTrigger>
      <TooltipContent side="top">{tooltipLabel}</TooltipContent>
    </Tooltip>
  );
});
