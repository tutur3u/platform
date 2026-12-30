import React, { useSyncExternalStore } from 'react';
import { Linking } from 'react-native';
import { TaskCommentsSection } from '../../features/boards/TaskCommentsSection';
import { getMessages, type Locale } from '../../l10n';
import type { TaskDetailController } from '../../state/task-detail-controller';
import { taskProblem, taskReason } from '../taskMessages';

/** The comments below an open task. */
export function Comments({
  detail,
  locale,
}: {
  readonly detail: TaskDetailController;
  readonly locale: Locale;
}) {
  const controller = detail.comments;
  const { load, failure, comments } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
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
      currentUserId={null}
      canAddComment
      canEditComment={false}
      canDeleteComment={false}
      locale={locale}
      initialDraft={controller.draft}
      onDraftChange={(draft) => {
        controller.draft = draft;
      }}
      onAddComment={async (body) => {
        const problem = await controller.add(body);
        if (!problem) return { ok: true };
        return {
          ok: false,
          reason: 'other',
          message:
            problem === 'unconfirmed'
              ? getMessages(locale).taskCommentUnconfirmed
              : taskProblem(problem, locale),
        };
      }}
      onOpenLink={(url) => void Linking.openURL(url).catch(() => undefined)}
      onRetry={() => void controller.load()}
    />
  );
}
