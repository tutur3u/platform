import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Card,
  EmptyState,
  Section,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { TaskActivitySection } from './TaskActivitySection';
import { TaskCommentsSection } from './TaskCommentsSection';
import { TaskLinksSection } from './TaskLinksSection';
import { TaskRevertSheet } from './TaskRevertSheet';
import type {
  TaskComment,
  TaskHistoryActionReturn,
  TaskHistoryFailureKind,
  TaskLink,
  TaskRevertCurrentState,
  TaskRevertField,
  TaskSnapshot,
  TaskTimelineEvent,
} from './taskHistoryTypes';

export interface TaskHistorySectionProps {
  /** Account + workspace identity; changing it resets drafts, closes sheets, and ignores late answers. */
  scopeKey: string;
  taskId: string;
  /** Overall area permission gate; when `no-permission`, hides all subsections and cached records. */
  status?: ScreenStatus;
  locale?: Locale;
  offline?: boolean;
  enabled?: boolean;

  currentUserId: string | null;
  commentsStatus: ScreenStatus;
  comments: readonly TaskComment[];
  commentsLoadFailure?: TaskHistoryFailureKind | null;
  commentsErrorBanner?: string | null;
  canAddComment: boolean;
  canEditComment: boolean;
  canDeleteComment: boolean;
  onRetryComments?: () => void;
  onAddComment?: (body: string) => TaskHistoryActionReturn;
  onEditComment?: (commentId: string, body: string) => TaskHistoryActionReturn;
  onDeleteComment?: (commentId: string) => TaskHistoryActionReturn;

  linksStatus: ScreenStatus;
  links: readonly TaskLink[];
  linksLoadFailure?: TaskHistoryFailureKind | null;
  linksErrorBanner?: string | null;
  canAddLink: boolean;
  canRemoveLink: boolean;
  onRetryLinks?: () => void;
  onAddLink?: (url: string) => TaskHistoryActionReturn;
  onRemoveLink?: (link: TaskLink) => TaskHistoryActionReturn;

  activityStatus: ScreenStatus;
  events: readonly TaskTimelineEvent[];
  activityLoadFailure?: TaskHistoryFailureKind | null;
  activityErrorBanner?: string | null;
  hasMoreActivity?: boolean;
  loadingMoreActivity?: boolean;
  onRetryActivity?: () => void;
  onLoadMoreActivity?: () => TaskHistoryActionReturn;

  canRevert: boolean;
  currentTask: TaskRevertCurrentState | null;
  snapshotHistoryId?: string | null;
  snapshotStatus?: ScreenStatus;
  snapshot?: TaskSnapshot | null;
  snapshotLoadFailure?: TaskHistoryFailureKind | null;
  snapshotErrorBanner?: string | null;
  reverting?: boolean;
  onLoadSnapshot?: (historyId: string) => void;
  onRetrySnapshot?: (historyId: string) => void;
  onRevert?: (
    historyId: string,
    fields: readonly TaskRevertField[]
  ) => TaskHistoryActionReturn;
  onReverted?: () => void;

  onOpenLink?: (url: string) => void;
  onUnsavedChange?: (hasUnsaved: boolean) => void;
}

/**
 * Combined task history panel (Comments, Linked resources, Activity, and
 * Snapshot/Revert sheet) for embedding in `TaskDetailScreen`.
 */
export function TaskHistorySection(props: TaskHistorySectionProps) {
  const contextKey = `${props.scopeKey}\u0000${props.taskId}`;
  return <TaskHistorySectionInner key={contextKey} {...props} />;
}

function TaskHistorySectionInner({
  scopeKey,
  taskId,
  status = 'ready',
  locale = 'en',
  offline = false,
  enabled = true,
  currentUserId,
  commentsStatus,
  comments,
  commentsLoadFailure,
  commentsErrorBanner,
  canAddComment,
  canEditComment,
  canDeleteComment,
  onRetryComments,
  onAddComment,
  onEditComment,
  onDeleteComment,
  linksStatus,
  links,
  linksLoadFailure,
  linksErrorBanner,
  canAddLink,
  canRemoveLink,
  onRetryLinks,
  onAddLink,
  onRemoveLink,
  activityStatus,
  events,
  activityLoadFailure,
  activityErrorBanner,
  hasMoreActivity,
  loadingMoreActivity,
  onRetryActivity,
  onLoadMoreActivity,
  canRevert,
  currentTask,
  snapshotHistoryId = null,
  snapshotStatus = 'loading',
  snapshot = null,
  snapshotLoadFailure,
  snapshotErrorBanner,
  reverting,
  onLoadSnapshot,
  onRetrySnapshot,
  onRevert,
  onReverted,
  onOpenLink,
  onUnsavedChange,
}: TaskHistorySectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);
  const [commentsUnsaved, setCommentsUnsaved] = useState(false);
  const [linksUnsaved, setLinksUnsaved] = useState(false);

  useEffect(() => {
    onUnsavedChange?.(commentsUnsaved || linksUnsaved);
  }, [commentsUnsaved, linksUnsaved, onUnsavedChange]);

  useEffect(() => {
    if (!canRevert && openHistoryId !== null) {
      setOpenHistoryId(null);
    }
  }, [canRevert, openHistoryId]);

  if (status === 'no-permission') {
    return (
      <Section title={m.taskCollabOpenDiscussion} grouped={false}>
        <Card testID="task-history-no-permission">
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={m.screenNoPermissionTitle}
            description={m.taskCollabForbidden}
          />
        </Card>
      </Section>
    );
  }

  return (
    <View testID="task-history-section" style={{ gap: theme.space['5'] }}>
      <TaskCommentsSection
        scopeKey={scopeKey}
        taskId={taskId}
        status={commentsStatus}
        comments={comments}
        currentUserId={currentUserId}
        canAddComment={canAddComment}
        canEditComment={canEditComment}
        canDeleteComment={canDeleteComment}
        locale={locale}
        offline={offline}
        loadFailure={commentsLoadFailure}
        errorBanner={commentsErrorBanner}
        enabled={enabled}
        onRetry={onRetryComments}
        onAddComment={onAddComment}
        onEditComment={onEditComment}
        onDeleteComment={onDeleteComment}
        onOpenLink={onOpenLink}
        onUnsavedChange={setCommentsUnsaved}
      />

      <TaskLinksSection
        scopeKey={scopeKey}
        taskId={taskId}
        status={linksStatus}
        links={links}
        canAddLink={canAddLink}
        canRemoveLink={canRemoveLink}
        locale={locale}
        offline={offline}
        loadFailure={linksLoadFailure}
        errorBanner={linksErrorBanner}
        enabled={enabled}
        onRetry={onRetryLinks}
        onAddLink={onAddLink}
        onRemoveLink={onRemoveLink}
        onOpenLink={onOpenLink}
        onUnsavedChange={setLinksUnsaved}
      />

      <TaskActivitySection
        scopeKey={scopeKey}
        taskId={taskId}
        status={activityStatus}
        events={events}
        canRevert={canRevert}
        locale={locale}
        offline={offline}
        loadFailure={activityLoadFailure}
        errorBanner={activityErrorBanner}
        enabled={enabled}
        hasMore={hasMoreActivity}
        loadingMore={loadingMoreActivity}
        onRetry={onRetryActivity}
        onLoadMore={onLoadMoreActivity}
        onOpenRevert={(event) => {
          setOpenHistoryId(event.id);
          onLoadSnapshot?.(event.id);
        }}
      />

      <TaskRevertSheet
        scopeKey={scopeKey}
        taskId={taskId}
        visible={openHistoryId !== null}
        historyId={openHistoryId}
        snapshotHistoryId={snapshotHistoryId}
        status={snapshotStatus}
        currentTask={currentTask}
        snapshot={snapshot}
        canRevert={canRevert}
        locale={locale}
        offline={offline}
        loadFailure={snapshotLoadFailure}
        errorBanner={snapshotErrorBanner}
        reverting={reverting}
        onRetry={
          openHistoryId && onRetrySnapshot
            ? () => onRetrySnapshot(openHistoryId)
            : undefined
        }
        onRevert={onRevert}
        onReverted={onReverted}
        onClose={() => setOpenHistoryId(null)}
      />
    </View>
  );
}
