import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Dialog,
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Select,
  Tabs,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { extractSafeErrorMessage } from './errorMessage';
import {
  requestStatusMeta,
  TimeRequestDetailSheet,
} from './TimeRequestDetailSheet';
import type {
  TimeRequestDecisionPayload,
  TimeRequestFilterStatus,
  TimeRequestItem,
  TimeRequestUserOption,
} from './types';

export type { TimeRequestDecisionAction } from './TimeRequestDetailSheet';

/** Matches server `MAX_SEARCH_LENGTH` in `updateRequestSchema` (`requests/[id]/route.ts:20-32`). */
export const MAX_REQUEST_REASON_LENGTH = 500;

export interface TimeRequestsScreenProps {
  /** Account and workspace scope key; changing it closes sheets/dialogs, drops drafts, and ignores late results. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  requests: readonly TimeRequestItem[];
  statusFilter: TimeRequestFilterStatus;
  selectedUserId: string | null;
  users?: readonly TimeRequestUserOption[];
  isManager?: boolean;
  canManage?: boolean;
  /** Workspace grace window (minutes) during which managers may revert Approved/Rejected requests. */
  statusChangeGracePeriodMinutes?: number;
  /** Optional clock provider for live grace-period and comment-window checks (defaults to `() => new Date()`). */
  now?: () => Date;
  onStatusFilterChange: (status: TimeRequestFilterStatus) => void;
  onUserFilterChange?: (userId: string | null) => void;
  onDecision?: (
    requestId: string,
    payload: TimeRequestDecisionPayload
  ) => void | Promise<void>;
  /** Opens the full request edit sheet (`TimeRequestEditSheet`) for the selected request. */
  onOpenEditRequest?: (request: TimeRequestItem) => void;
  onAddComment?: (requestId: string, content: string) => void | Promise<void>;
  onEditComment?: (
    requestId: string,
    commentId: string,
    content: string
  ) => void | Promise<void>;
  onDeleteComment?: (
    requestId: string,
    commentId: string
  ) => void | Promise<void>;
  onOpenProofImage?: (requestId: string, url: string, index: number) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const ALL_USERS_VALUE = '__all_users__';
const DEFAULT_NOW = () => new Date();

export function TimeRequestsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  requests,
  statusFilter,
  selectedUserId,
  users = [],
  isManager = false,
  canManage = true,
  statusChangeGracePeriodMinutes,
  now = DEFAULT_NOW,
  onStatusFilterChange,
  onUserFilterChange,
  onDecision,
  onOpenEditRequest,
  onAddComment,
  onEditComment,
  onDeleteComment,
  onOpenProofImage,
  onBack,
  onRetry,
  errorDescription,
}: TimeRequestsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [retainedSelectedRequest, setRetainedSelectedRequest] =
    useState<TimeRequestItem | null>(null);
  const [reasonAction, setReasonAction] = useState<
    'reject' | 'needs_info' | null
  >(null);
  const [reasonText, setReasonText] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [reasonSubmitError, setReasonSubmitError] = useState<string | null>(
    null
  );
  const [commentText, setCommentText] = useState('');
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(
    null
  );
  const [deleteCommentError, setDeleteCommentError] = useState<string | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const prevScopeRef = useRef(scopeKey);
  const prevSelectedIdRef = useRef(selectedId);
  const reasonActionRef = useRef(reasonAction);
  reasonActionRef.current = reasonAction;
  const deletingCommentRef = useRef(deletingCommentId);
  deletingCommentRef.current = deletingCommentId;
  const activeDecisionScopeRef = useRef<string | null>(null);
  const activeCommentScopeRef = useRef<string | null>(null);
  const commentLatestRef = useRef(commentText);
  commentLatestRef.current = commentText;

  const currentScopeRecordKey = () =>
    `${scopeKeyRef.current}::${selectedIdRef.current ?? ''}`;

  const resetDetailOverlayState = () => {
    setReasonAction(null);
    setReasonText('');
    setReasonError(null);
    setReasonSubmitError(null);
    setCommentText('');
    setDeletingCommentId(null);
    setDeleteCommentError(null);
    setActionError(null);
    setConfirmDiscardOpen(false);
  };

  const closeDetailSheet = () => {
    setSelectedId(null);
    setRetainedSelectedRequest(null);
  };

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    activeDecisionScopeRef.current = null;
    activeCommentScopeRef.current = null;
    setSelectedId(null);
    setRetainedSelectedRequest(null);
    resetDetailOverlayState();
  }, [scopeKey]);

  useEffect(() => {
    if (prevSelectedIdRef.current === selectedId) return;
    prevSelectedIdRef.current = selectedId;
    activeDecisionScopeRef.current = null;
    activeCommentScopeRef.current = null;
    resetDetailOverlayState();
  }, [selectedId]);

  useEffect(() => {
    if (!canManage || status === 'no-permission') {
      setReasonAction(null);
      setReasonSubmitError(null);
      setDeletingCommentId(null);
      setDeleteCommentError(null);
      setConfirmDiscardOpen(false);
      if (status === 'no-permission') {
        setSelectedId(null);
        setRetainedSelectedRequest(null);
      }
    }
  }, [canManage, status]);

  const decisionLock = useSubmitLock({
    onError: (error) => {
      if (activeDecisionScopeRef.current !== currentScopeRecordKey()) return;
      const msg = extractSafeErrorMessage(error, m.commonSomethingWentWrong);
      if (reasonActionRef.current !== null) {
        setReasonSubmitError(msg);
      } else {
        setActionError(msg);
      }
    },
  });

  const commentLock = useSubmitLock({
    onError: (error) => {
      if (activeCommentScopeRef.current !== currentScopeRecordKey()) return;
      const msg = extractSafeErrorMessage(error, m.commonSomethingWentWrong);
      if (deletingCommentRef.current !== null) {
        setDeleteCommentError(msg);
      } else {
        setActionError(msg);
      }
    },
  });

  const liveSelectedRequest = useMemo(
    () =>
      selectedId
        ? (requests.find((item) => item.id === selectedId) ?? null)
        : null,
    [requests, selectedId]
  );

  useEffect(() => {
    if (selectedId === null) {
      setRetainedSelectedRequest(null);
      return;
    }
    if (liveSelectedRequest) {
      setRetainedSelectedRequest((prev) =>
        prev === liveSelectedRequest ? prev : liveSelectedRequest
      );
    }
  }, [selectedId, liveSelectedRequest]);

  const activeRequest =
    selectedId !== null
      ? (liveSelectedRequest ?? retainedSelectedRequest)
      : null;

  const statusTabs = useMemo(
    () => [
      { key: 'pending' as const, label: m.timerRequestPending },
      { key: 'approved' as const, label: m.timerRequestApproved },
      { key: 'rejected' as const, label: m.timerRequestRejected },
      { key: 'needs_info' as const, label: m.timerRequestNeedsInfo },
      { key: 'all' as const, label: m.timerRequestsFilterAllStatuses },
    ],
    [m]
  );

  const userOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: ALL_USERS_VALUE, label: m.timerRequestsFilterAllUsers },
      ...users.map((u) => ({ value: u.id, label: u.name })),
    ],
    [users, m.timerRequestsFilterAllUsers]
  );

  const runDecisionPayload = (payload: TimeRequestDecisionPayload) => {
    if (!activeRequest || !onDecision || !canManage) return;
    const requestId = activeRequest.id;
    const submittedKey = `${scopeKey}::${requestId}`;
    activeDecisionScopeRef.current = submittedKey;
    setActionError(null);
    setReasonSubmitError(null);
    decisionLock.run(async () => {
      await onDecision(requestId, payload);
      if (currentScopeRecordKey() !== submittedKey) return;
      setReasonAction(null);
      setReasonText('');
      setReasonError(null);
      setReasonSubmitError(null);
    });
  };

  const runSimpleDecision = (action: 'approve' | 'resubmit') => {
    runDecisionPayload({ action });
  };

  const handleConfirmReason = () => {
    if (!reasonAction) return;
    const trimmed = reasonText.trim();
    if (trimmed.length === 0) {
      setReasonError(
        reasonAction === 'needs_info' ? m.timerInfoRequired : m.commonRequired
      );
      return;
    }
    if (trimmed.length > MAX_REQUEST_REASON_LENGTH) {
      setReasonError(
        formatMessage(
          m.timerRequestReasonTooLong,
          { max: MAX_REQUEST_REASON_LENGTH },
          locale
        )
      );
      return;
    }
    setReasonError(null);
    if (reasonAction === 'needs_info') {
      runDecisionPayload({ action: 'needs_info', needs_info_reason: trimmed });
      return;
    }
    runDecisionPayload({ action: 'reject', rejection_reason: trimmed });
  };

  const handlePostComment = () => {
    if (!activeRequest || !onAddComment || !canManage) return;
    const submitted = commentLatestRef.current.trim();
    if (submitted.length === 0) return;
    const rawBeforeSend = commentLatestRef.current;
    const requestId = activeRequest.id;
    const submittedKey = `${scopeKey}::${requestId}`;
    activeCommentScopeRef.current = submittedKey;
    setActionError(null);
    commentLock.run(async () => {
      await onAddComment(requestId, submitted);
      if (currentScopeRecordKey() !== submittedKey) {
        return;
      }
      if (commentLatestRef.current === rawBeforeSend) {
        setCommentText('');
      }
    });
  };

  const handleConfirmDeleteComment = () => {
    if (
      !activeRequest ||
      !deletingCommentId ||
      !onDeleteComment ||
      !canManage
    ) {
      return;
    }
    const requestId = activeRequest.id;
    const targetComment = deletingCommentId;
    const submittedKey = `${scopeKey}::${requestId}`;
    activeCommentScopeRef.current = submittedKey;
    setDeleteCommentError(null);
    commentLock.run(async () => {
      await onDeleteComment(requestId, targetComment);
      if (currentScopeRecordKey() !== submittedKey) return;
      setDeletingCommentId(null);
      setDeleteCommentError(null);
    });
  };

  return (
    <Screen title={m.timerRequestsTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={requests.length > 0}
        errorBanner={errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.timerNoSessions,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          }}
        >
          <Tabs<TimeRequestFilterStatus>
            testID="time-requests-status-tabs"
            scrollable
            value={statusFilter}
            onChange={onStatusFilterChange}
            items={statusTabs}
          />

          {isManager && users.length > 0 && onUserFilterChange ? (
            <Select<string>
              testID="time-requests-user-select"
              label={m.timerRequestsFilterUserLabel}
              placeholder={m.timerRequestsFilterAllUsers}
              closeLabel={m.commonClose}
              value={selectedUserId ?? ALL_USERS_VALUE}
              options={userOptions}
              onChange={(val) =>
                onUserFilterChange(val === ALL_USERS_VALUE ? null : val)
              }
            />
          ) : null}

          {requests.length === 0 ? (
            <EmptyState
              icon="document-text-outline"
              title={m.timerNoSessions}
            />
          ) : (
            <Section grouped>
              {requests.map((item, idx) => {
                const badge = requestStatusMeta(item.status, m);
                return (
                  <ListRow
                    key={item.id}
                    testID={`time-request-row-${item.id}`}
                    title={item.title}
                    subtitle={`${item.requesterName} · ${item.timeRangeLabel} · ${item.durationLabel}`}
                    showChevron
                    divider={idx < requests.length - 1}
                    trailing={
                      <View style={[styles.badges, { gap: theme.space['1'] }]}>
                        {item.syncPending ? (
                          <Badge
                            testID={`time-request-sync-${item.id}`}
                            label={m.offlineEditQueued}
                            tone="orange"
                          />
                        ) : null}
                        <Badge
                          testID={`time-request-status-${item.id}`}
                          label={badge.label}
                          tone={badge.tone}
                        />
                      </View>
                    }
                    onPress={() => {
                      setSelectedId(item.id);
                      setRetainedSelectedRequest(item);
                    }}
                  />
                );
              })}
            </Section>
          )}
        </ScrollView>
      </ScreenStateGate>

      <TimeRequestDetailSheet
        scopeKey={scopeKey}
        locale={locale}
        request={activeRequest}
        canManage={canManage}
        isManager={isManager}
        statusChangeGracePeriodMinutes={statusChangeGracePeriodMinutes}
        now={now}
        actionError={actionError}
        decisionLocked={decisionLock.isLocked}
        commentLocked={commentLock.isLocked}
        commentText={commentText}
        onCommentTextChange={setCommentText}
        onClose={closeDetailSheet}
        onRequestCloseWithDirtyCheck={() => setConfirmDiscardOpen(true)}
        onDecision={onDecision ? runSimpleDecision : undefined}
        onOpenReasonDialog={(action) => {
          setReasonText('');
          setReasonError(null);
          setReasonSubmitError(null);
          setReasonAction(action);
        }}
        onPostComment={onAddComment ? handlePostComment : undefined}
        onEditComment={onEditComment}
        onRequestDeleteComment={
          onDeleteComment
            ? (commentId) => {
                setDeleteCommentError(null);
                setDeletingCommentId(commentId);
              }
            : undefined
        }
        onOpenEditRequest={onOpenEditRequest}
        onOpenProofImage={onOpenProofImage}
      />

      <Dialog
        visible={reasonAction !== null}
        title={
          reasonAction === 'needs_info' ? m.timerRequestInfo : m.timerReject
        }
        confirmLabel={
          reasonAction === 'needs_info' ? m.timerSubmitInfo : m.timerReject
        }
        cancelLabel={m.commonCancel}
        destructive={reasonAction === 'reject'}
        confirmLoading={decisionLock.isLocked}
        onConfirm={handleConfirmReason}
        onCancel={() => {
          if (!decisionLock.isLocked) {
            setReasonSubmitError(null);
            setReasonAction(null);
          }
        }}
        testID="time-request-reason-dialog"
      >
        <View style={{ gap: theme.space['2'] }}>
          {reasonSubmitError ? (
            <Banner
              testID="time-request-reason-error"
              title={reasonSubmitError}
              tone="error"
            />
          ) : null}
          <TextField
            testID="time-request-reason-input"
            placeholder={
              reasonAction === 'needs_info'
                ? m.timerInfoRequired
                : m.timerRequestRejectionReason
            }
            editable={!decisionLock.isLocked}
            value={reasonText}
            errorText={reasonError ?? undefined}
            onChangeText={(next) => {
              setReasonError(null);
              setReasonSubmitError(null);
              setReasonText(next);
            }}
          />
        </View>
      </Dialog>

      <Dialog
        visible={deletingCommentId !== null}
        title={m.timerRequestDeleteComment}
        description={m.timerRequestDeleteCommentConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={commentLock.isLocked}
        onConfirm={handleConfirmDeleteComment}
        onCancel={() => {
          if (!commentLock.isLocked) {
            setDeleteCommentError(null);
            setDeletingCommentId(null);
          }
        }}
        testID="time-request-delete-comment-dialog"
      >
        {deleteCommentError ? (
          <Banner
            testID="time-request-delete-comment-error"
            title={deleteCommentError}
            tone="error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          closeDetailSheet();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="time-request-discard-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', alignItems: 'center' },
});
