/**
 * Per-user display preferences for tasks, stored as user configs. Each reader
 * falls back to the default when the config is unset or holds an unknown value.
 */

/** Show the ticket identifier (such as `EVE-7`) before task titles. */
export const TASKS_SHOW_TASK_IDENTIFIER_CONFIG_ID =
  'TASKS_SHOW_TASK_IDENTIFIER';
export const DEFAULT_SHOW_TASK_IDENTIFIER = false;

/** Whether the editor's Details disclosure starts expanded. */
export const TASK_DETAILS_DEFAULT_EXPANDED_CONFIG_ID =
  'TASK_DETAILS_DEFAULT_EXPANDED';
export const DEFAULT_TASK_DETAILS_EXPANDED = true;

/** The description editor's formatting toolbar: always shown or on focus. */
export const TASK_EDITOR_TOOLBAR_CONFIG_ID = 'TASK_EDITOR_TOOLBAR';
export const TASK_EDITOR_TOOLBAR_MODES = ['always', 'on_demand'] as const;
export type TaskEditorToolbarMode = (typeof TASK_EDITOR_TOOLBAR_MODES)[number];
export const DEFAULT_TASK_EDITOR_TOOLBAR_MODE: TaskEditorToolbarMode = 'always';

export function readTaskEditorToolbarMode(
  value: unknown
): TaskEditorToolbarMode {
  return (
    TASK_EDITOR_TOOLBAR_MODES.find((mode) => mode === value) ??
    DEFAULT_TASK_EDITOR_TOOLBAR_MODE
  );
}

/**
 * Where clicking a task opens its preview. Both keep the board mounted; the
 * full page opens only from an explicit action or a direct link. The stored
 * `TASK_OPEN_MODE` config can still hold `page` from older settings, which
 * opens the side panel.
 */
export const TASK_PREVIEW_MODES = ['sidebar', 'dialog'] as const;
export type TaskPreviewMode = (typeof TASK_PREVIEW_MODES)[number];
export const DEFAULT_TASK_PREVIEW_MODE: TaskPreviewMode = 'sidebar';

export function readTaskPreviewMode(value: unknown): TaskPreviewMode {
  return (
    TASK_PREVIEW_MODES.find((mode) => mode === value) ??
    DEFAULT_TASK_PREVIEW_MODE
  );
}

/** Ticket labels a task title shows under the identifier preference. */
export function getVisibleTicketLabels<T>(
  labels: T[],
  showIdentifier: boolean
) {
  return showIdentifier ? labels : [];
}
