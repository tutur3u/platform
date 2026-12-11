import { Move } from '@tuturuuu/icons';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import {
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { cn } from '@tuturuuu/utils/format';
import { useState } from 'react';
import { clearTaskCommandSearchOnEscape } from '../../../shared/task-command-search-input';
import {
  TASK_LIST_PICKER_SURFACE_CLASS,
  TaskListPicker,
} from '../../../shared/task-list-picker';
import { TaskControlledSubmenu } from './task-submenu-controller';

interface TaskMoveMenuProps {
  forceOpen?: boolean;
  currentListId: string;
  availableLists: TaskList[];
  isLoading: boolean;
  onMoveToList: (listId: string) => void;
  onMenuItemSelect: (e: Event, action: () => void) => void;
  onRequestOpenCreateDialog: () => void;
  translations?: {
    move?: string;
  };
}

export function TaskMoveMenu({
  forceOpen,
  currentListId,
  availableLists,
  isLoading,
  onMoveToList,
  onMenuItemSelect,
  onRequestOpenCreateDialog,
  translations,
}: TaskMoveMenuProps) {
  const moveLabel = translations?.move ?? 'Move';
  const [searchQuery, setSearchQuery] = useState('');

  const syntheticSelectEvent = () =>
    ({ preventDefault: () => {} }) as unknown as Event;

  if (availableLists.length === 0) {
    return null;
  }

  return (
    <TaskControlledSubmenu submenuId="move" forceOpen={forceOpen}>
      <DropdownMenuSubTrigger>
        <div className="h-4 w-4">
          <Move className="h-4 w-4 text-dynamic-blue" />
        </div>
        <div className="flex w-full items-center justify-between">
          <span>{moveLabel}</span>
        </div>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        className={cn(
          TASK_LIST_PICKER_SURFACE_CLASS,
          'max-h-(--radix-dropdown-menu-content-available-height)'
        )}
        onEscapeKeyDown={(event) =>
          clearTaskCommandSearchOnEscape(event, searchQuery, setSearchQuery)
        }
      >
        <TaskListPicker
          selectedListId={currentListId}
          availableLists={availableLists}
          disabled={isLoading}
          onSelectList={(listId) => {
            onMenuItemSelect(syntheticSelectEvent(), () =>
              onMoveToList(listId)
            );
          }}
          onRequestOpenCreateDialog={onRequestOpenCreateDialog}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          enableNumericShortcuts={!!forceOpen}
        />
      </DropdownMenuSubContent>
    </TaskControlledSubmenu>
  );
}
