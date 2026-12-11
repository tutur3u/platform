'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useOptionalTaskDialogContext } from '../../../providers/task-dialog-provider';
import {
  type BackgroundTaskCreateOptions,
  restoreFailedTaskCreateDraft,
  submitTaskCreateInBackground,
} from './background-task-create';

type SubmitOptions = Omit<
  BackgroundTaskCreateOptions,
  'messages' | 'reopenCreate' | 'notifyFailure'
>;

/**
 * Submits a create form in the background. A failed save offers Retry, which
 * reopens the create form with the typed content when a task dialog provider
 * is mounted and otherwise saves the same content again.
 */
export function useBackgroundTaskCreate() {
  const t = useTranslations('ws-task-boards.dialog');
  const createTaskDialog = useOptionalTaskDialogContext()?.createTask;

  return useCallback(
    (options: SubmitOptions) =>
      submitTaskCreateInBackground({
        ...options,
        messages: {
          title: t('create_failed_title'),
          retry: t('retry'),
          description: (error) =>
            t('create_recovery', { error: error || t('create_unconfirmed') }),
        },
        reopenCreate: createTaskDialog
          ? (draft, listId) => {
              if (!restoreFailedTaskCreateDraft(options.draftStorageKey, draft))
                return false;
              createTaskDialog(
                options.boardId,
                draft?.selectedListId || listId
              );
              return true;
            }
          : undefined,
      }),
    [createTaskDialog, t]
  );
}
