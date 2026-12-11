'use client';

import { Check } from '@tuturuuu/icons';
import type { SupportedColor } from '@tuturuuu/types/primitives/SupportedColors';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import { CommandItem } from '@tuturuuu/ui/command';
import { cn } from '@tuturuuu/utils/format';
import {
  taskListStatusIcon,
  taskListStatusToneClass,
} from '../task-edit-dialog/components/task-list-trigger-styles';
import { TaskOptionShortcutHint } from '../task-option-shortcuts';

/** Static list-color dots; class names built at runtime would not compile. */
export const taskListColorDotClass: Record<SupportedColor, string> = {
  GRAY: 'bg-dynamic-gray',
  RED: 'bg-dynamic-red',
  BLUE: 'bg-dynamic-blue',
  GREEN: 'bg-dynamic-green',
  YELLOW: 'bg-dynamic-yellow',
  ORANGE: 'bg-dynamic-orange',
  PURPLE: 'bg-dynamic-purple',
  PINK: 'bg-dynamic-pink',
  INDIGO: 'bg-dynamic-indigo',
  CYAN: 'bg-dynamic-cyan',
};

function ListColorDot({ color }: { color?: SupportedColor | null }) {
  return (
    <span
      aria-hidden="true"
      data-list-color={color ?? 'GRAY'}
      className={cn(
        'size-2 shrink-0 rounded-full',
        taskListColorDotClass[color ?? 'GRAY'] ?? taskListColorDotClass.GRAY,
        !color || color === 'GRAY' ? 'opacity-50' : undefined
      )}
    />
  );
}

interface TaskListPickerRowProps {
  list: TaskList;
  displayName: string;
  /** Single-list sections lead with the status icon instead of a color dot. */
  showStatusIcon: boolean;
  isSelected: boolean;
  disabled: boolean;
  shortcutDigit: number;
  showShortcut: boolean;
  onSelect: () => void;
}

export function TaskListPickerRow({
  list,
  displayName,
  showStatusIcon,
  isSelected,
  disabled,
  shortcutDigit,
  showShortcut,
  onSelect,
}: TaskListPickerRowProps) {
  const StatusIcon = taskListStatusIcon[list.status];
  const hasCustomColor = !!list.color && list.color !== 'GRAY';

  return (
    <CommandItem
      value={`${displayName} ${list.id}`}
      disabled={disabled}
      onSelect={onSelect}
      aria-current={isSelected ? 'true' : undefined}
      data-task-list-id={list.id}
      className="gap-2.5"
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        {showStatusIcon ? (
          <StatusIcon
            className={cn('size-4', taskListStatusToneClass[list.status])}
          />
        ) : (
          <ListColorDot color={list.color} />
        )}
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          isSelected ? 'font-medium text-foreground' : undefined
        )}
      >
        {displayName}
      </span>
      {showStatusIcon && hasCustomColor && <ListColorDot color={list.color} />}
      <TaskOptionShortcutHint digit={shortcutDigit} visible={showShortcut} />
      <Check
        aria-hidden="true"
        className={cn(
          'size-4 shrink-0 text-primary',
          isSelected ? 'opacity-100' : 'opacity-0'
        )}
      />
    </CommandItem>
  );
}
