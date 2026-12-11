'use client';

import {
  useUserBooleanConfig,
  useUserConfig,
} from '@tuturuuu/ui/hooks/use-user-config';
import {
  DEFAULT_SHOW_TASK_IDENTIFIER,
  DEFAULT_TASK_DETAILS_EXPANDED,
  DEFAULT_TASK_EDITOR_TOOLBAR_MODE,
  readTaskEditorToolbarMode,
  TASK_DETAILS_DEFAULT_EXPANDED_CONFIG_ID,
  TASK_EDITOR_TOOLBAR_CONFIG_ID,
  TASKS_SHOW_TASK_IDENTIFIER_CONFIG_ID,
} from './task-display-preferences';

export function useShowTaskIdentifier(options?: { enabled?: boolean }) {
  return useUserBooleanConfig(
    TASKS_SHOW_TASK_IDENTIFIER_CONFIG_ID,
    DEFAULT_SHOW_TASK_IDENTIFIER,
    options
  ).value;
}

export function useTaskDetailsDefaultExpanded() {
  return useUserBooleanConfig(
    TASK_DETAILS_DEFAULT_EXPANDED_CONFIG_ID,
    DEFAULT_TASK_DETAILS_EXPANDED
  ).value;
}

export function useTaskEditorToolbarMode() {
  const { data } = useUserConfig(
    TASK_EDITOR_TOOLBAR_CONFIG_ID,
    DEFAULT_TASK_EDITOR_TOOLBAR_MODE
  );
  return readTaskEditorToolbarMode(data);
}
