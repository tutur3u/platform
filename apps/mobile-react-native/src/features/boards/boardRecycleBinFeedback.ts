import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { BannerTone } from '../../ui';
import {
  formatFailedItemNames,
  type NormalizedBatchActionResult,
} from './boardTrashTypes';

export interface BatchFeedback {
  readonly tone: BannerTone;
  readonly title: string;
}

export function buildTaskBatchFeedback(
  kind: 'restore' | 'delete',
  result: NormalizedBatchActionResult,
  resolveTaskLabel: (taskId: string) => string,
  locale: Locale
): BatchFeedback {
  const m = getMessages(locale);
  const succeededCount = result.succeededIds.length;
  const failedCount = result.failed.length;
  const failedNames = formatFailedItemNames(result.failed, resolveTaskLabel);

  if (failedCount === 0) {
    return {
      tone: 'success',
      title: formatMessage(
        kind === 'restore'
          ? m.boardTrashBulkRestoreAllSuccess
          : m.boardTrashBulkDeleteAllSuccess,
        { count: succeededCount },
        locale
      ),
    };
  }

  if (succeededCount > 0) {
    return {
      tone: 'warning',
      title: formatMessage(
        kind === 'restore'
          ? m.boardTrashBulkRestorePartial
          : m.boardTrashBulkDeletePartial,
        {
          succeeded: succeededCount,
          failed: failedCount,
          names: failedNames,
        },
        locale
      ),
    };
  }

  return {
    tone: 'error',
    title: formatMessage(
      kind === 'restore'
        ? m.boardTrashBulkRestoreAllFailed
        : m.boardTrashBulkDeleteAllFailed,
      { failed: failedCount, names: failedNames },
      locale
    ),
  };
}
