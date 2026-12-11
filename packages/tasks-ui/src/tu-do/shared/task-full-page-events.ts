/**
 * Asks the task dialog manager to show the open task as a full page. Clicking
 * a task always opens it in place; this event is the explicit way out.
 */
export const OPEN_TASK_FULL_PAGE_EVENT = 'tuturuuu:open-task-full-page';

export interface OpenTaskFullPagePayload {
  taskId: string;
}

export function requestOpenTaskFullPage(taskId: string) {
  window.dispatchEvent(
    new CustomEvent<OpenTaskFullPagePayload>(OPEN_TASK_FULL_PAGE_EVENT, {
      detail: { taskId },
    })
  );
}

/** Whether the browser shows a standalone `?taskView=page` task page. */
export function isOnTaskFullPage() {
  return (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('taskView') === 'page'
  );
}

/**
 * The open mode for the task on screen: a standalone `?taskView=page` URL shows
 * the full page; anything else opens in the saved preview location.
 */
export function resolveTaskOpenMode({
  standaloneTaskId,
  previewMode,
}: {
  standaloneTaskId: string | null;
  previewMode: 'sidebar' | 'dialog';
}): 'sidebar' | 'dialog' | 'page' {
  return standaloneTaskId ? 'page' : previewMode;
}
