import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/zonedTime';
import { isRequestGracePeriodActive } from '../../logic/time-tracker/validation';
import {
  Badge,
  Banner,
  Button,
  Card,
  IconButton,
  Section,
  Sheet,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type BadgeTone,
} from '../../ui';
import { extractSafeErrorMessage } from './errorMessage';
import { TimeRequestProofGallery } from './TimeRequestProofGallery';
import type {
  TimeRequestComment,
  TimeRequestItem,
  TimeRequestStatus,
} from './types';

export type TimeRequestDecisionAction =
  | 'approve'
  | 'reject'
  | 'needs_info'
  | 'resubmit';

/** Matches Flutter `request_comment.dart:58` and server `comments/[commentId]/route.ts:79,195`. */
export const COMMENT_EDIT_WINDOW_MS = 15 * 60 * 1000;

export function isCommentWithinEditWindow(
  createdAt: string | null | undefined,
  nowDate: Date
): boolean {
  if (!createdAt) return false;
  const parsed = parseTimestamp(createdAt);
  if (!parsed) return false;
  return nowDate.getTime() - parsed.getTime() <= COMMENT_EDIT_WINDOW_MS;
}

export function requestStatusMeta(
  status: TimeRequestStatus,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'approved':
      return { label: m.timerRequestApproved, tone: 'green' };
    case 'rejected':
      return { label: m.timerRequestRejected, tone: 'destructive' };
    case 'needs_info':
      return { label: m.timerRequestNeedsInfo, tone: 'orange' };
    default:
      return { label: m.timerRequestPending, tone: 'blue' };
  }
}

export interface TimeRequestDetailSheetProps {
  scopeKey: string;
  locale: Locale;
  request: TimeRequestItem | null;
  canManage: boolean;
  isManager: boolean;
  statusChangeGracePeriodMinutes?: number;
  now: () => Date;
  actionError: string | null;
  decisionLocked: boolean;
  commentLocked: boolean;
  commentText: string;
  onCommentTextChange: (text: string) => void;
  onClose: () => void;
  onRequestCloseWithDirtyCheck: (hasUnsaved: boolean) => void;
  onDecision?: (action: 'approve' | 'resubmit') => void;
  onOpenReasonDialog: (action: 'reject' | 'needs_info') => void;
  onPostComment?: () => void;
  onEditComment?: (
    requestId: string,
    commentId: string,
    content: string
  ) => void | Promise<void>;
  onRequestDeleteComment?: (commentId: string) => void;
  onOpenEditRequest?: (request: TimeRequestItem) => void;
  onOpenProofImage?: (requestId: string, url: string, index: number) => void;
}

const MAX_TIMEOUT_MS = 2_147_483_647;

export function TimeRequestDetailSheet({
  scopeKey,
  locale,
  request,
  canManage,
  isManager,
  statusChangeGracePeriodMinutes,
  now,
  actionError,
  decisionLocked,
  commentLocked,
  commentText,
  onCommentTextChange,
  onClose,
  onRequestCloseWithDirtyCheck,
  onDecision,
  onOpenReasonDialog,
  onPostComment,
  onEditComment,
  onRequestDeleteComment,
  onOpenEditRequest,
  onOpenProofImage,
}: TimeRequestDetailSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentText, setEditCommentText] = useState('');
  const [commentEditError, setCommentEditError] = useState<string | null>(null);
  const [graceTick, setGraceTick] = useState(0);
  const [commentTick, setCommentTick] = useState(0);

  const scopeAndRecordRef = useRef(`${scopeKey}::${request?.id ?? ''}`);
  scopeAndRecordRef.current = `${scopeKey}::${request?.id ?? ''}`;
  const activeCommentEditKeyRef = useRef<string | null>(null);

  useEffect(() => {
    activeCommentEditKeyRef.current = null;
    setEditingCommentId(null);
    setEditCommentText('');
    setCommentEditError(null);
  }, [scopeKey, request?.id]);

  useEffect(() => {
    if (!canManage) {
      setEditingCommentId(null);
    }
  }, [canManage]);

  const decidedAt =
    request?.status === 'approved'
      ? (request.approvedAt ?? request.decidedAt ?? null)
      : request?.status === 'rejected'
        ? (request.rejectedAt ?? request.decidedAt ?? null)
        : null;

  useEffect(() => {
    if (
      !request ||
      !isManager ||
      statusChangeGracePeriodMinutes === undefined ||
      statusChangeGracePeriodMinutes <= 0 ||
      decidedAt === null
    ) {
      return;
    }
    const parsed = parseTimestamp(decidedAt);
    if (!parsed) return;
    const remainingMs =
      parsed.getTime() +
      statusChangeGracePeriodMinutes * 60_000 -
      now().getTime();
    if (remainingMs <= 0) return;

    const timer = setTimeout(
      () => {
        setGraceTick((tick) => tick + 1);
      },
      Math.min(remainingMs + 50, MAX_TIMEOUT_MS)
    );
    return () => clearTimeout(timer);
  }, [request, isManager, statusChangeGracePeriodMinutes, decidedAt, now]);

  useEffect(() => {
    if (!request?.comments || request.comments.length === 0) return;
    const nowMs = now().getTime();
    let minRemainingMs = Number.POSITIVE_INFINITY;
    for (const comment of request.comments) {
      if (!comment.createdAt) continue;
      const parsed = parseTimestamp(comment.createdAt);
      if (!parsed) continue;
      const remaining = parsed.getTime() + COMMENT_EDIT_WINDOW_MS - nowMs;
      if (remaining > 0 && remaining < minRemainingMs) {
        minRemainingMs = remaining;
      }
    }
    if (!Number.isFinite(minRemainingMs)) return;

    const timer = setTimeout(
      () => {
        setCommentTick((tick) => tick + 1);
      },
      Math.min(minRemainingMs + 50, MAX_TIMEOUT_MS)
    );
    return () => clearTimeout(timer);
  }, [request?.comments, now, commentTick]);

  const currentNow = useMemo(() => {
    void graceTick;
    void commentTick;
    return now();
  }, [now, graceTick, commentTick]);

  const canRevert = useMemo(() => {
    if (
      !request ||
      statusChangeGracePeriodMinutes === undefined ||
      statusChangeGracePeriodMinutes <= 0 ||
      decidedAt === null
    ) {
      return false;
    }
    return isRequestGracePeriodActive(
      decidedAt,
      statusChangeGracePeriodMinutes,
      currentNow
    );
  }, [request, statusChangeGracePeriodMinutes, decidedAt, currentNow]);

  useEffect(() => {
    if (!editingCommentId || !request?.comments) return;
    const activeComment = request.comments.find(
      (c) => c.id === editingCommentId
    );
    if (
      !activeComment ||
      !isCommentWithinEditWindow(activeComment.createdAt, currentNow)
    ) {
      setEditingCommentId(null);
      setEditCommentText('');
    }
  }, [editingCommentId, request?.comments, currentNow]);

  const commentEditLock = useSubmitLock({
    onError: (error) => {
      if (activeCommentEditKeyRef.current !== scopeAndRecordRef.current) return;
      setCommentEditError(
        extractSafeErrorMessage(error, m.commonSomethingWentWrong)
      );
    },
  });

  const canEditThisRequest =
    Boolean(request) &&
    canManage &&
    Boolean(request?.canEdit) &&
    Boolean(onOpenEditRequest) &&
    (request?.status === 'pending' || request?.status === 'needs_info');

  const anyBusy = decisionLocked || commentLocked || commentEditLock.isLocked;

  const hasUnsavedInput =
    commentText.trim().length > 0 || editingCommentId !== null;

  const handleSaveCommentEdit = (comment: TimeRequestComment) => {
    if (!request || !onEditComment || !canManage) return;
    if (!isCommentWithinEditWindow(comment.createdAt, now())) return;
    const trimmed = editCommentText.trim();
    if (trimmed.length === 0) return;
    const key = scopeAndRecordRef.current;
    activeCommentEditKeyRef.current = key;
    setCommentEditError(null);
    commentEditLock.run(async () => {
      await onEditComment(request.id, comment.id, trimmed);
      if (scopeAndRecordRef.current !== key) return;
      setEditingCommentId(null);
      setEditCommentText('');
    });
  };

  const statusInfo = request ? requestStatusMeta(request.status, m) : null;

  return (
    <Sheet
      visible={request !== null}
      onClose={() => {
        if (anyBusy) return;
        if (hasUnsavedInput) {
          onRequestCloseWithDirtyCheck(true);
          return;
        }
        onClose();
      }}
      dismissDisabled={anyBusy}
      title={request?.title ?? m.timerRequestsTitle}
      closeLabel={m.commonClose}
      testID="time-request-detail-sheet"
    >
      {request && statusInfo ? (
        <View style={{ gap: theme.space['3'] }}>
          {actionError ? (
            <Banner
              testID="time-request-action-error"
              title={actionError}
              tone="error"
            />
          ) : null}

          <View style={[styles.metaRow, { gap: theme.space['2'] }]}>
            <Badge label={statusInfo.label} tone={statusInfo.tone} />
            <Text variant="small" tone="muted">
              {`${request.requesterName} · ${request.durationLabel}`}
            </Text>
          </View>

          {canEditThisRequest && onOpenEditRequest ? (
            <View style={styles.row}>
              <Button
                testID="time-request-edit"
                label={m.timerRequestEdit}
                size="sm"
                variant="outline"
                disabled={anyBusy}
                onPress={() => onOpenEditRequest(request)}
              />
            </View>
          ) : null}

          <Text variant="small" tone="muted">
            {request.timeRangeLabel}
          </Text>

          {request.description ? (
            <Text variant="body">{request.description}</Text>
          ) : null}

          <Text variant="small" tone="muted">
            {formatMessage(
              m.timerRequestProofImagesCount,
              {
                current: request.proofImageCount,
                max: request.maxProofImages ?? 5,
              },
              locale
            )}
          </Text>

          {request.proofImageUrls && request.proofImageUrls.length > 0 ? (
            <TimeRequestProofGallery
              key={request.id}
              requestId={request.id}
              imageUrls={request.proofImageUrls}
              locale={locale}
              onOpenProofImage={onOpenProofImage}
            />
          ) : null}

          {request.rejectionReason ? (
            <Banner
              title={m.timerRequestRejectionReason}
              description={request.rejectionReason}
              tone="error"
            />
          ) : null}

          {request.needsInfoReason ? (
            <Banner
              title={m.timerRequestNeedsInfoReason}
              description={request.needsInfoReason}
              tone="warning"
            />
          ) : null}

          {canManage && isManager && onDecision ? (
            <View style={[styles.actionWrap, { gap: theme.space['2'] }]}>
              {request.status === 'pending' ? (
                <>
                  <Button
                    testID="time-request-approve"
                    label={m.timerApprove}
                    size="sm"
                    variant="primary"
                    disabled={decisionLocked}
                    onPress={() => onDecision('approve')}
                  />
                  <Button
                    testID="time-request-needs-info"
                    label={m.timerRequestInfo}
                    size="sm"
                    variant="outline"
                    disabled={decisionLocked}
                    onPress={() => onOpenReasonDialog('needs_info')}
                  />
                  <Button
                    testID="time-request-reject"
                    label={m.timerReject}
                    size="sm"
                    variant="destructive"
                    disabled={decisionLocked}
                    onPress={() => onOpenReasonDialog('reject')}
                  />
                </>
              ) : null}

              {request.status === 'approved' && canRevert ? (
                <Button
                  testID="time-request-revert-rejected"
                  label={m.timerRequestRevertToRejected}
                  size="sm"
                  variant="destructive"
                  disabled={decisionLocked}
                  onPress={() => onOpenReasonDialog('reject')}
                />
              ) : null}

              {request.status === 'rejected' && canRevert ? (
                <Button
                  testID="time-request-revert-approved"
                  label={m.timerRequestRevertToApproved}
                  size="sm"
                  variant="primary"
                  disabled={decisionLocked}
                  onPress={() => onDecision('approve')}
                />
              ) : null}
            </View>
          ) : null}

          {canManage &&
          request.status === 'needs_info' &&
          request.canResubmit &&
          onDecision ? (
            <Button
              testID="time-request-resubmit"
              label={m.timerRequestResubmit}
              variant="primary"
              disabled={decisionLocked}
              onPress={() => onDecision('resubmit')}
              fullWidth
            />
          ) : null}

          <Section title={m.timerRequestComments}>
            <View style={{ gap: theme.space['2'] }}>
              {commentEditError ? (
                <Banner
                  testID="time-request-comment-edit-error"
                  title={commentEditError}
                  tone="error"
                />
              ) : null}

              {!request.comments || request.comments.length === 0 ? (
                <Text variant="small" tone="muted">
                  {m.timerRequestNoComments}
                </Text>
              ) : (
                request.comments.map((comment) => {
                  const isEditing = editingCommentId === comment.id;
                  const withinEditWindow = isCommentWithinEditWindow(
                    comment.createdAt,
                    currentNow
                  );
                  const allowEdit =
                    canManage &&
                    Boolean(comment.canEdit ?? comment.canDelete) &&
                    withinEditWindow &&
                    Boolean(onEditComment);
                  const allowDelete =
                    canManage &&
                    Boolean(comment.canDelete) &&
                    withinEditWindow &&
                    Boolean(onRequestDeleteComment);

                  return (
                    <Card
                      key={comment.id}
                      testID={`time-request-comment-${comment.id}`}
                    >
                      <View style={{ gap: theme.space['1'] }}>
                        <View style={styles.metaRow}>
                          <Text variant="ui-sm" style={styles.flex}>
                            {comment.authorName}
                          </Text>
                          <Text variant="small" tone="muted">
                            {comment.createdAtLabel}
                          </Text>
                          {allowEdit ? (
                            <IconButton
                              testID={`time-request-edit-comment-${comment.id}`}
                              icon="create-outline"
                              accessibilityLabel={m.commonEdit}
                              disabled={
                                commentLocked || commentEditLock.isLocked
                              }
                              onPress={() => {
                                setCommentEditError(null);
                                if (isEditing) {
                                  setEditingCommentId(null);
                                  setEditCommentText('');
                                } else {
                                  setEditingCommentId(comment.id);
                                  setEditCommentText(comment.content);
                                }
                              }}
                            />
                          ) : null}
                          {allowDelete && onRequestDeleteComment ? (
                            <IconButton
                              testID={`time-request-delete-comment-${comment.id}`}
                              icon="trash-outline"
                              accessibilityLabel={m.timerRequestDeleteComment}
                              disabled={
                                commentLocked || commentEditLock.isLocked
                              }
                              onPress={() => onRequestDeleteComment(comment.id)}
                            />
                          ) : null}
                        </View>

                        {isEditing ? (
                          <View style={{ gap: theme.space['2'] }}>
                            <TextField
                              testID={`time-request-edit-comment-input-${comment.id}`}
                              placeholder={m.inputPlaceholderComment}
                              editable={!commentEditLock.isLocked}
                              value={editCommentText}
                              onChangeText={setEditCommentText}
                            />
                            <View
                              style={[styles.row, { gap: theme.space['2'] }]}
                            >
                              <View style={styles.flex}>
                                <Button
                                  testID={`time-request-cancel-edit-comment-${comment.id}`}
                                  label={m.timerRequestCancelEditComment}
                                  size="sm"
                                  variant="outline"
                                  disabled={commentEditLock.isLocked}
                                  onPress={() => {
                                    setEditingCommentId(null);
                                    setEditCommentText('');
                                    setCommentEditError(null);
                                  }}
                                  fullWidth
                                />
                              </View>
                              <View style={styles.flex}>
                                <Button
                                  testID={`time-request-save-edit-comment-${comment.id}`}
                                  label={m.timerSave}
                                  size="sm"
                                  variant="primary"
                                  loading={commentEditLock.isLocked}
                                  disabled={
                                    commentEditLock.isLocked ||
                                    editCommentText.trim().length === 0
                                  }
                                  onPress={() => handleSaveCommentEdit(comment)}
                                  fullWidth
                                />
                              </View>
                            </View>
                          </View>
                        ) : (
                          <Text variant="body">{comment.content}</Text>
                        )}
                      </View>
                    </Card>
                  );
                })
              )}

              {canManage && onPostComment ? (
                <View style={{ gap: theme.space['2'] }}>
                  <TextField
                    testID="time-request-comment-input"
                    placeholder={m.timerRequestAddComment}
                    editable={!commentLocked}
                    value={commentText}
                    onChangeText={onCommentTextChange}
                  />
                  <Button
                    testID="time-request-post-comment"
                    label={m.timerRequestPostComment}
                    variant="outline"
                    loading={commentLocked}
                    disabled={commentLocked || commentText.trim().length === 0}
                    onPress={onPostComment}
                    fullWidth
                  />
                </View>
              ) : null}
            </View>
          </Section>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  actionWrap: { flexDirection: 'row', flexWrap: 'wrap' },
});
