'use client';

import { Plus } from '@tuturuuu/icons';
import type { TaskBoardStatus } from '@tuturuuu/types/primitives/TaskBoard';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@tuturuuu/ui/command';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { EmptyStateCard } from '../empty-state-card';
import { TaskCommandSearchInput } from '../task-command-search-input';
import { useCommandModifierEnterGuard } from '../task-edit-dialog/components/command-modifier-enter';
import {
  taskListStatusIcon,
  taskListStatusToneClass,
} from '../task-edit-dialog/components/task-list-trigger-styles';
import { handleTaskOptionShortcut } from '../task-option-shortcuts';
import {
  type TaskListLabels,
  translateTaskListNameForDisplay,
} from '../utils/translate-task-list-display-name';
import { TaskListPickerRow } from './task-list-picker-row';
import {
  buildTaskListPickerSections,
  chunkTaskListPickerSections,
  flattenTaskListPickerSections,
} from './task-list-picker-sections';

/**
 * Classes for the portaled surface that hosts the picker: it never grows past
 * the space Radix measured beside the trigger, and clips its own rounded
 * corners so the border stays whole on every side.
 */
export const TASK_LIST_PICKER_SURFACE_CLASS =
  'flex w-72 max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0';

/** Space kept between the picker and the viewport edge. */
export const TASK_LIST_PICKER_COLLISION_PADDING = 8;

export interface TaskListPickerProps {
  /** The task's current list; it gets a check mark. Empty for none. */
  selectedListId?: string | null;
  availableLists: TaskList[];
  disabled?: boolean;
  onSelectList: (listId: string) => void;
  /** Shows "Add new list" when set; the caller owns the create dialog. */
  onRequestOpenCreateDialog?: () => void;
  className?: string;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  enableNumericShortcuts?: boolean;
  /**
   * When set, Cmd/Ctrl+Enter skips the highlighted list and calls this
   * instead; other callers keep the default Enter selection.
   */
  onModifierEnter?: () => void;
}

/**
 * The one task-list picker: lists grouped by status, with a status with a
 * single list collapsed into one row. Render it inside a portaled surface
 * (`PopoverContent`, `DropdownMenuSubContent`) using
 * `TASK_LIST_PICKER_SURFACE_CLASS` so its border is never clipped.
 */
export function TaskListPicker({
  selectedListId,
  availableLists,
  disabled = false,
  onSelectList,
  onRequestOpenCreateDialog,
  className,
  searchQuery: controlledSearchQuery,
  onSearchQueryChange,
  enableNumericShortcuts = false,
  onModifierEnter,
}: TaskListPickerProps) {
  const t = useTranslations();
  const modifierEnter = useCommandModifierEnterGuard(onModifierEnter);
  const [internalSearchQuery, setInternalSearchQuery] = useState('');
  const searchQuery = controlledSearchQuery ?? internalSearchQuery;
  const setSearchQuery = onSearchQueryChange ?? setInternalSearchQuery;

  const statusLabels = useMemo(
    (): Record<TaskBoardStatus, string> => ({
      not_started: t('common.list_name_to_do'),
      active: t('common.list_name_in_progress'),
      review: t('common.list_name_review'),
      done: t('common.list_name_done'),
      closed: t('common.list_name_closed'),
      documents: t('common.documents'),
    }),
    [t]
  );

  const nameLabels = useMemo<TaskListLabels>(
    () => ({
      toDo: statusLabels.not_started,
      inProgress: statusLabels.active,
      review: statusLabels.review,
      done: statusLabels.done,
      closed: statusLabels.closed,
      documents: statusLabels.documents,
    }),
    [statusLabels]
  );

  const sections = useMemo(
    () =>
      buildTaskListPickerSections(availableLists, {
        query: searchQuery,
        selectedListId,
        getDisplayName: (list) =>
          translateTaskListNameForDisplay(list.name, nameLabels),
        getStatusLabel: (status) => statusLabels[status],
      }),
    [availableLists, nameLabels, searchQuery, selectedListId, statusLabels]
  );
  const blocks = useMemo(
    () => chunkTaskListPickerSections(sections),
    [sections]
  );
  const orderedLists = useMemo(
    () => flattenTaskListPickerSections(sections),
    [sections]
  );
  const shortcutIndexById = new Map(
    orderedLists.slice(0, 9).map((list, index) => [list.id, index + 1])
  );

  const addNewListLabel = t('ws-task-boards.layout_settings.add_new_list');
  const openCreateDialog = () => {
    if (!disabled) onRequestOpenCreateDialog?.();
  };
  const selectList = (listId: string) =>
    onModifierEnter
      ? modifierEnter.guard(() => onSelectList(listId))
      : () => onSelectList(listId);

  if (availableLists.length === 0) {
    return (
      <div className={cn('w-full min-w-0 p-0', className)}>
        {onRequestOpenCreateDialog ? (
          <EmptyStateCard
            title={t('ws-task-boards.dialog.no_lists_found')}
            description={t('ws-task-boards.select_or_create_list')}
            actionLabel={addNewListLabel}
            ActionIcon={Plus}
            onAction={openCreateDialog}
          />
        ) : (
          <p className="py-6 text-center text-muted-foreground text-xs">
            {t('ws-task-boards.dialog.no_lists_found')}
          </p>
        )}
      </div>
    );
  }

  const renderRow = (list: TaskList, showStatusIcon: boolean) => (
    <TaskListPickerRow
      key={list.id}
      list={list}
      displayName={translateTaskListNameForDisplay(list.name, nameLabels)}
      showStatusIcon={showStatusIcon}
      isSelected={selectedListId === list.id}
      disabled={disabled}
      shortcutDigit={shortcutIndexById.get(list.id) ?? 0}
      showShortcut={enableNumericShortcuts && shortcutIndexById.has(list.id)}
      onSelect={selectList(list.id)}
    />
  );

  return (
    <Command
      shouldFilter={false}
      label={t('ws-task-boards.dialog.field.list')}
      className={cn('min-h-0 w-full min-w-0 rounded-none', className)}
      onKeyDownCapture={(event) => {
        if (onModifierEnter && modifierEnter.handleKeyDownCapture(event)) {
          return;
        }
        handleTaskOptionShortcut(event, enableNumericShortcuts, (digit) => {
          const list = digit > 0 ? orderedLists[digit - 1] : undefined;
          if (!list || disabled) return false;
          onSelectList(list.id);
          return true;
        });
      }}
    >
      <TaskCommandSearchInput
        value={searchQuery}
        onValueChange={setSearchQuery}
        placeholder={`${t('common.search')}...`}
      />
      <CommandList className="max-h-80 min-h-0">
        {blocks.length === 0 && (
          <div className="py-6 text-center text-muted-foreground text-xs">
            {t('ws-task-boards.dialog.no_lists_found')}
          </div>
        )}
        {blocks.map((block) => {
          if (block.kind === 'rows') {
            return (
              <CommandGroup
                key={`rows-${block.sections[0]?.status}`}
                data-task-list-picker-block="rows"
              >
                {block.sections.map((section) =>
                  section.lists.map((list) => renderRow(list, true))
                )}
              </CommandGroup>
            );
          }

          const { section } = block;
          const StatusIcon = taskListStatusIcon[section.status];
          return (
            <CommandGroup
              key={section.status}
              data-task-list-picker-block="group"
              heading={
                <span className="flex items-center gap-2.5">
                  <StatusIcon
                    aria-hidden="true"
                    className={cn(
                      'size-4',
                      taskListStatusToneClass[section.status]
                    )}
                  />
                  {statusLabels[section.status]}
                </span>
              }
            >
              {section.lists.map((list) => renderRow(list, false))}
            </CommandGroup>
          );
        })}
        {onRequestOpenCreateDialog && (
          <>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem
                value={addNewListLabel}
                className="gap-2.5 text-muted-foreground"
                disabled={disabled}
                onSelect={modifierEnter.guard(openCreateDialog)}
              >
                <Plus className="size-4" />
                {addNewListLabel}
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
    </Command>
  );
}
