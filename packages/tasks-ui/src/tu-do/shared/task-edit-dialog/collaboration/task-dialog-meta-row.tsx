'use client';

import { ExternalSourceBadgeView } from './external-source-badge';
import { useTaskExternalRef } from './use-task-links';

interface TaskDialogMetaRowProps {
  wsId: string;
  /** Undefined while creating a task. */
  taskId?: string;
}

/**
 * The imported task's source under the title. The task's list is changed
 * through the Status property, so this row holds nothing else and takes no
 * space for tasks without an external source.
 */
export function TaskDialogMetaRow({ wsId, taskId }: TaskDialogMetaRowProps) {
  const { data: externalRef } = useTaskExternalRef(wsId, taskId);
  if (!taskId || !externalRef) return null;

  return (
    <div className="px-4 pb-2 md:px-8">
      <ExternalSourceBadgeView externalRef={externalRef} />
    </div>
  );
}
