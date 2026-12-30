import React, { useState, useSyncExternalStore } from 'react';
import { Linking } from 'react-native';
import { TaskCommentsSection } from '../../features/boards/TaskCommentsSection';
import type { TaskFailure } from '../../data/task-api';
import type { TaskHistoryActionResult } from '../../features/boards/taskHistoryTypes';
import { getMessages, type Locale } from '../../l10n';
import type { TaskDetailController } from '../../state/task-detail-controller';
import { useHoldSignIn } from '../shell/signInHold';
import { taskProblem, taskReason } from '../taskMessages';

/** What the section is told about a change. */
function answer(
  problem: TaskFailure | { readonly changedTo: string } | null,
  locale: Locale,
  unconfirmed?: string
): TaskHistoryActionResult {
  if (!problem) return { ok: true };
  if (typeof problem === 'object') {
    return {
      ok: false,
      reason: 'other',
      message: getMessages(locale).taskCommentChanged,
      currentBody: problem.changedTo,
    };
  }
  return {
    ok: false,
    reason: 'other',
    message:
      (problem === 'unconfirmed' && unconfirmed) ||
      taskProblem(problem, locale),
  };
}

/** The comments below an open task. */
export function Comments({
  detail,
  locale,
}: {
  readonly detail: TaskDetailController;
  readonly locale: Locale;
}) {
  const controller = detail.comments;
  const { load, failure, comments, draft, busy } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  // The controller does not announce the text of an edit.
  const [, setUnsaved] = useState(controller.unsaved);
  useHoldSignIn(controller.unsaved);
  const offline = failure === 'offline';
  return (
    <TaskCommentsSection
      scopeKey={detail.ref.workspaceId}
      taskId={detail.ref.id}
      status={
        failure === 'forbidden'
          ? 'no-permission'
          : comments
            ? 'ready'
            : load === 'failed'
              ? 'error'
              : 'loading'
      }
      offline={offline}
      errorBanner={
        failure && comments && !offline ? taskReason(failure, locale) : null
      }
      comments={comments ?? []}
      currentUserId={controller.userId}
      canAddComment={!detail.viewOnly}
      canEditComment={!detail.viewOnly}
      canDeleteComment={!detail.viewOnly}
      locale={locale}
      enabled={!busy}
      draft={draft}
      onDraftChange={controller.type}
      initialEdit={controller.edit}
      onEditChange={(edit) => {
        controller.edit = edit;
        setUnsaved(controller.unsaved);
      }}
      onAddComment={async (body) =>
        answer(
          await controller.add(body),
          locale,
          getMessages(locale).taskCommentUnconfirmed
        )
      }
      onEditComment={async (id, body) =>
        answer(await controller.save(id, body), locale)
      }
      onDeleteComment={async (id) =>
        answer(await controller.remove(id), locale)
      }
      onOpenLink={(url) => void Linking.openURL(url).catch(() => undefined)}
      onRetry={() => void controller.load()}
    />
  );
}
