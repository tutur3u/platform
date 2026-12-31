import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  TextArea,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { TaskCommentItem } from './TaskCommentItem';
import { TaskHistorySectionCard } from './TaskHistorySectionCard';
import {
  resolveActionFailureMessage,
  summarizeCommentExcerpt,
} from './taskHistoryLogic';
import type {
  TaskComment,
  TaskHistoryActionReturn,
  TaskHistoryFailureKind,
} from './taskHistoryTypes';

const COMMENT_MAX_LENGTH = 65536;

export interface TaskCommentsSectionProps {
  /** Account + workspace identity; changing it resets drafts, dialogs, and ignores late answers. */
  scopeKey: string;
  taskId: string;
  status: ScreenStatus;
  comments: readonly TaskComment[];
  currentUserId: string | null;
  canAddComment: boolean;
  canEditComment: boolean;
  canDeleteComment: boolean;
  locale?: Locale;
  offline?: boolean;
  loadFailure?: TaskHistoryFailureKind | null;
  errorBanner?: string | null;
  /** False while the board saves another change. */
  enabled?: boolean;
  onRetry?: () => void;
  onAddComment?: (body: string) => TaskHistoryActionReturn;
  onEditComment?: (commentId: string, body: string) => TaskHistoryActionReturn;
  onDeleteComment?: (commentId: string) => TaskHistoryActionReturn;
  onOpenLink?: (url: string) => void;
  onUnsavedChange?: (hasUnsaved: boolean) => void;
  /** The new comment's text, where the page keeps it itself. */
  draft?: string;
  onDraftChange?: (draft: string) => void;
  /** A changed comment, for a page that keeps it while it is closed. */
  initialEdit?: CommentEdit | null;
  onEditChange?: (edit: CommentEdit | null) => void;
}

export interface CommentEdit {
  /** The comment as it was when the change began. */
  readonly comment: TaskComment;
  /** The text a save may replace: that one, or a newer one once it was named. */
  readonly baseline: string;
  readonly draft: string;
}

const editOf = (comment: TaskComment): CommentEdit => ({
  comment,
  baseline: comment.body,
  draft: comment.body,
});

/** `comments`, with one that is gone back in its place. */
function withGone(
  comments: readonly TaskComment[],
  gone: TaskComment
): readonly TaskComment[] {
  const at = (comment: TaskComment) => Date.parse(comment.createdAt ?? '');
  const next = comments.findIndex((comment) => at(comment) > at(gone));
  return next < 0
    ? [...comments, gone]
    : [...comments.slice(0, next), gone, ...comments.slice(next)];
}

/**
 * Task comments list and Markdown composer matching Flutter's `TaskCommentsSection`.
 * Scoped by `scopeKey` and `taskId` so switching workspace, account, or task
 * clears drafts, closes editors/dialogs, and drops stale async results.
 */
export function TaskCommentsSection(props: TaskCommentsSectionProps) {
  const contextKey = `${props.scopeKey}\u0000${props.taskId}`;
  return <TaskCommentsSectionInner key={contextKey} {...props} />;
}

function TaskCommentsSectionInner({
  status,
  comments,
  currentUserId,
  canAddComment,
  canEditComment,
  canDeleteComment,
  locale = 'en',
  offline = false,
  loadFailure = null,
  errorBanner = null,
  enabled = true,
  onRetry,
  onAddComment,
  onEditComment,
  onDeleteComment,
  onOpenLink,
  onUnsavedChange,
  draft,
  onDraftChange,
  initialEdit = null,
  onEditChange,
}: TaskCommentsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [ownDraft, setOwnDraft] = useState('');
  const newDraft = draft ?? ownDraft;
  const [composerError, setComposerError] = useState<string | null>(null);

  const [edit, setEdit] = useState<CommentEdit | null>(initialEdit);
  const [editError, setEditError] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<TaskComment | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDiscardEdit, setConfirmDiscardEdit] = useState(false);
  const [pendingEditSwitch, setPendingEditSwitch] =
    useState<TaskComment | null>(null);

  const changeDraft = (text: string) => {
    setOwnDraft(text);
    onDraftChange?.(text);
  };

  const mountedRef = useRef(true);
  const addLock = useSubmitLock();
  const editLock = useSubmitLock();
  const deleteLock = useSubmitLock();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isOwnComment = (comment: TaskComment): boolean =>
    currentUserId !== null &&
    currentUserId.length > 0 &&
    comment.author?.id === currentUserId;

  const editingComment =
    comments.find((comment) => comment.id === edit?.comment.id) ?? null;
  const typed = edit !== null && edit.draft !== edit.comment.body;
  const isRead = status === 'ready' || status === 'empty';

  const canStillEditActive =
    edit !== null &&
    status !== 'no-permission' &&
    canEditComment &&
    Boolean(onEditComment) &&
    (editingComment !== null
      ? isOwnComment(editingComment)
      : // What was typed outlives its comment, until the person discards it.
        typed || !isRead);
  const gone =
    canStillEditActive && editingComment === null && isRead
      ? edit.comment
      : null;
  const shown = gone ? withGone(comments, gone) : comments;

  useEffect(() => {
    if (edit !== null && !canStillEditActive) {
      setEdit(null);
      setEditError(null);
      setConfirmDiscardEdit(false);
      setPendingEditSwitch(null);
    }
  }, [edit, canStillEditActive]);

  const canStillDeletePending =
    pendingDelete !== null &&
    status !== 'no-permission' &&
    canDeleteComment &&
    Boolean(onDeleteComment) &&
    isOwnComment(pendingDelete);

  useEffect(() => {
    if (pendingDelete !== null && !canStillDeletePending) {
      setPendingDelete(null);
      setDeleteError(null);
    }
  }, [pendingDelete, canStillDeletePending]);

  const hasUnsavedEdit =
    canStillEditActive && typed && edit.draft !== editingComment?.body;
  const hasUnsaved = newDraft.trim().length > 0 || hasUnsavedEdit;

  useEffect(() => {
    onUnsavedChange?.(hasUnsaved);
  }, [hasUnsaved, onUnsavedChange]);

  const latestEditChange = useRef(onEditChange);
  latestEditChange.current = onEditChange;
  useEffect(() => {
    latestEditChange.current?.(edit);
  }, [edit]);

  useEffect(() => {
    if (
      !hasUnsavedEdit ||
      typeof BackHandler?.addEventListener !== 'function'
    ) {
      return;
    }
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (editLock.isLocked) return true;
        setPendingEditSwitch(null);
        setConfirmDiscardEdit(true);
        return true;
      }
    );
    return () => subscription.remove();
  }, [hasUnsavedEdit, editLock.isLocked]);

  const handleSubmitNew = () => {
    const trimmed = newDraft.trim();
    if (
      !onAddComment ||
      !canAddComment ||
      !enabled ||
      offline ||
      trimmed.length === 0
    ) {
      return;
    }
    setComposerError(null);
    addLock.run(async () => {
      try {
        const result = await onAddComment(trimmed);
        if (!mountedRef.current) return;
        const failure = resolveActionFailureMessage(
          result,
          false,
          m.taskCollabCommentFailed,
          locale
        );
        if (failure !== null) {
          setComposerError(failure);
          return;
        }
        changeDraft('');
        setComposerError(null);
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setComposerError(
          resolveActionFailureMessage(
            error,
            true,
            m.taskCollabCommentFailed,
            locale
          )
        );
      }
    });
  };

  const handleStartEdit = (comment: TaskComment) => {
    if (
      !canEditComment ||
      !onEditComment ||
      !isOwnComment(comment) ||
      !enabled
    ) {
      return;
    }
    if (hasUnsavedEdit && edit.comment.id !== comment.id) {
      setPendingEditSwitch(comment);
      setConfirmDiscardEdit(true);
      return;
    }
    setEdit(editOf(comment));
    setEditError(null);
    setConfirmDiscardEdit(false);
    setPendingEditSwitch(null);
  };

  const handleCancelEdit = () => {
    if (editLock.isLocked) return;
    if (hasUnsavedEdit) {
      setPendingEditSwitch(null);
      setConfirmDiscardEdit(true);
      return;
    }
    setEdit(null);
    setEditError(null);
  };

  const handleSaveEdit = () => {
    if (!editingComment || !onEditComment || !canStillEditActive || offline) {
      return;
    }
    const trimmed = edit.draft.trim();
    if (trimmed.length === 0) return;
    setEditError(null);
    editLock.run(async () => {
      try {
        const result = await onEditComment(editingComment.id, trimmed);
        if (!mountedRef.current) return;
        const failure = resolveActionFailureMessage(
          result,
          false,
          m.taskCollabCommentFailed,
          locale
        );
        if (failure !== null) {
          setEditError(failure);
          // The person has been told, so the next save may replace this text.
          const now = result && !result.ok ? result.currentBody : undefined;
          if (now !== undefined) {
            setEdit((last) => last && { ...last, baseline: now });
          }
          return;
        }
        setEdit(null);
        setEditError(null);
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setEditError(
          resolveActionFailureMessage(
            error,
            true,
            m.taskCollabCommentFailed,
            locale
          )
        );
      }
    });
  };

  const handleConfirmDelete = () => {
    if (
      !pendingDelete ||
      !onDeleteComment ||
      !canStillDeletePending ||
      offline
    ) {
      return;
    }
    const targetId = pendingDelete.id;
    setDeleteError(null);
    deleteLock.run(async () => {
      try {
        const result = await onDeleteComment(targetId);
        if (!mountedRef.current) return;
        const failure = resolveActionFailureMessage(
          result,
          false,
          m.taskCollabCommentFailed,
          locale
        );
        if (failure !== null) {
          setDeleteError(failure);
          return;
        }
        setPendingDelete(null);
        setDeleteError(null);
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setDeleteError(
          resolveActionFailureMessage(
            error,
            true,
            m.taskCollabCommentFailed,
            locale
          )
        );
      }
    });
  };

  const effectiveStatus: ScreenStatus =
    status === 'ready' && shown.length === 0 ? 'empty' : status;

  const showComposer =
    (effectiveStatus === 'ready' || effectiveStatus === 'empty') &&
    canAddComment &&
    Boolean(onAddComment);

  const canSubmitNew =
    enabled && !offline && !addLock.isLocked && newDraft.trim().length > 0;

  return (
    <>
      <TaskHistorySectionCard
        title={m.taskCollabComments}
        status={effectiveStatus}
        locale={locale}
        offline={offline}
        hasSavedContent={shown.length > 0}
        loadFailure={loadFailure}
        errorBanner={errorBanner}
        emptyMessage={m.taskCollabNoComments}
        loadErrorMessage={m.taskCollabCommentsLoadFailed}
        onRetry={onRetry}
        testIDPrefix="task-comments"
      >
        <View style={{ gap: theme.space['3'] }}>
          {shown.length > 0 ? (
            <Card padded={false}>
              {shown.map((comment, idx) => {
                const mine = isOwnComment(comment);
                const isEditingThis =
                  canStillEditActive && edit.comment.id === comment.id;
                const isBusyThis =
                  (isEditingThis && editLock.isLocked) ||
                  (pendingDelete?.id === comment.id && deleteLock.isLocked);

                return (
                  <TaskCommentItem
                    key={comment.id}
                    comment={comment}
                    divided={idx > 0}
                    locale={locale}
                    enabled={enabled}
                    offline={offline}
                    showEditButton={
                      mine &&
                      !isEditingThis &&
                      canEditComment &&
                      Boolean(onEditComment)
                    }
                    showDeleteButton={
                      mine &&
                      !isEditingThis &&
                      canDeleteComment &&
                      Boolean(onDeleteComment)
                    }
                    isEditing={isEditingThis}
                    isBusy={isBusyThis}
                    isGone={comment === gone}
                    changedBody={
                      isEditingThis &&
                      comment.body !== edit.comment.body &&
                      comment.body !== edit.draft.trim()
                        ? comment.body
                        : null
                    }
                    editDraft={isEditingThis ? edit.draft : ''}
                    editError={editError}
                    editLocked={editLock.isLocked}
                    onStartEdit={() => handleStartEdit(comment)}
                    onChangeEditDraft={(text) => {
                      setEdit((last) => last && { ...last, draft: text });
                      if (editError) setEditError(null);
                    }}
                    onCancelEdit={handleCancelEdit}
                    onSaveEdit={handleSaveEdit}
                    onRequestDelete={() => {
                      setDeleteError(null);
                      setPendingDelete(comment);
                    }}
                    onOpenLink={onOpenLink}
                  />
                );
              })}
            </Card>
          ) : null}

          {showComposer ? (
            <View
              testID="task-comment-composer"
              style={{ gap: theme.space['2'] }}
            >
              {composerError ? (
                <Banner
                  testID="task-comment-composer-error"
                  tone="error"
                  title={composerError}
                />
              ) : null}
              <TextArea
                testID="task-comment-input"
                value={newDraft}
                onChangeText={(text) => {
                  changeDraft(text);
                  if (composerError) setComposerError(null);
                }}
                placeholder={m.taskCollabCommentPlaceholder}
                maxLength={COMMENT_MAX_LENGTH}
                editable={enabled && !offline && !addLock.isLocked}
                minHeight={84}
              />
              <View style={styles.composerActions}>
                <Button
                  testID="task-comment-submit"
                  label={m.taskCollabComment}
                  icon="send-outline"
                  size="sm"
                  loading={addLock.isLocked}
                  disabled={!canSubmitNew}
                  onPress={handleSubmitNew}
                />
              </View>
            </View>
          ) : null}
        </View>

        <Dialog
          testID="task-comment-delete-dialog"
          visible={canStillDeletePending}
          title={m.taskCollabDeleteCommentTitle}
          description={
            pendingDelete
              ? formatMessage(
                  m.taskCollabDeleteCommentPreview,
                  {
                    excerpt: summarizeCommentExcerpt(
                      pendingDelete.body,
                      locale
                    ),
                  },
                  locale
                )
              : m.taskCollabDeleteCommentDescription
          }
          confirmLabel={m.commonDelete}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={deleteLock.isLocked}
          onCancel={() => {
            if (!deleteLock.isLocked) {
              setPendingDelete(null);
              setDeleteError(null);
            }
          }}
          onConfirm={handleConfirmDelete}
        >
          {deleteError ? (
            <Banner
              testID="task-comment-delete-error"
              tone="error"
              title={deleteError}
            />
          ) : null}
        </Dialog>
      </TaskHistorySectionCard>
      <Dialog
        testID="task-comment-discard-dialog"
        visible={confirmDiscardEdit && hasUnsavedEdit}
        title={m.taskDetailDiscardTitle}
        description={m.taskDetailDiscardDescription}
        confirmLabel={m.taskDetailDiscardAction}
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        onCancel={() => {
          setConfirmDiscardEdit(false);
          setPendingEditSwitch(null);
        }}
        onConfirm={() => {
          setConfirmDiscardEdit(false);
          if (pendingEditSwitch) {
            const next = pendingEditSwitch;
            setPendingEditSwitch(null);
            setEdit(editOf(next));
            setEditError(null);
            return;
          }
          setEdit(null);
          setEditError(null);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  composerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
});
