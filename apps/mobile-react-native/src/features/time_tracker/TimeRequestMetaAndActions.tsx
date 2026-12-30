import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/zonedTime';
import type { ApprovalStatus } from '../../logic/time-tracker/types';
import { isRequestGracePeriodActive } from '../../logic/time-tracker/validation';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  extractSafeErrorMessage,
  formatWholeSecondsDetailed,
  formatZonedDateTimeDisplay,
} from './partsHelpers';
import type {
  TimeRequestDecisionPayload,
  TimeRequestLastModifiedMeta,
} from './partsTypes';

/** Matches server `MAX_SEARCH_LENGTH` in `updateRequestSchema` (`requests/[id]/route.ts:20-32`). */
export const MAX_REQUEST_REASON_LENGTH = 500;

export interface TimeRequestLastModifiedRowProps {
  meta: TimeRequestLastModifiedMeta;
  locale?: Locale;
  timeZone?: string;
}

/**
 * Renders the "Last modified by" row matching Flutter's `request_detail_sheet.dart:262-293`
 * for approved, rejected, and needs_info requests.
 */
export function TimeRequestLastModifiedRow({
  meta,
  locale = 'en',
  timeZone = 'UTC',
}: TimeRequestLastModifiedRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  let valueText: string | null = null;

  if (meta.status === 'approved' && meta.approvedAt) {
    const parsed = parseTimestamp(meta.approvedAt);
    if (parsed) {
      valueText = formatMessage(
        m.timerRequestApprovedByAt,
        {
          name:
            meta.approvedByName?.trim() || m.timerRequestActivityUnknownUser,
          date: formatZonedDateTimeDisplay(parsed.getTime(), timeZone),
        },
        locale
      );
    }
  } else if (meta.status === 'rejected' && meta.rejectedAt) {
    const parsed = parseTimestamp(meta.rejectedAt);
    if (parsed) {
      valueText = formatMessage(
        m.timerRequestRejectedByAt,
        {
          name:
            meta.rejectedByName?.trim() || m.timerRequestActivityUnknownUser,
          date: formatZonedDateTimeDisplay(parsed.getTime(), timeZone),
        },
        locale
      );
    }
  } else if (meta.status === 'needs_info') {
    valueText = formatMessage(
      m.timerRequestInfoRequestedBy,
      {
        name:
          meta.needsInfoRequestedByName?.trim() ||
          m.timerRequestActivityUnknownUser,
      },
      locale
    );
  }

  if (!valueText) return null;

  return (
    <View
      testID="time-request-last-modified-row"
      style={[styles.metaRow, { gap: theme.space['1'] }]}
    >
      <Text variant="small" tone="muted">
        {m.timerRequestLastModifiedBy}
      </Text>
      <Text testID="time-request-last-modified-value" variant="ui-sm">
        {valueText}
      </Text>
    </View>
  );
}

export interface TimeRequestDecisionBarProps {
  /** Account and workspace scope key; changing it closes dialogs and ignores late results. */
  scopeKey: string;
  requestId: string;
  requesterName: string;
  /** Whole seconds requested, shown alongside requester before any approve/reject decision. */
  durationSeconds: number;
  status: ApprovalStatus;
  /** `manage_time_tracking_requests` right; approve, reject, request-info, and revert appear only when true. */
  canManageRequests: boolean;
  canResubmit?: boolean;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  statusChangeGracePeriodMinutes?: number;
  now?: () => Date;
  locale?: Locale;
  onDecision?: (
    requestId: string,
    payload: TimeRequestDecisionPayload
  ) => void | Promise<void>;
}

const DEFAULT_NOW = () => new Date();
const MAX_TIMEOUT_MS = 2_147_483_647;

type PendingDialogKind =
  | 'approve'
  | 'revert_approve'
  | 'reject'
  | 'revert_reject'
  | 'needs_info'
  | null;

/**
 * Permission-gated decision bar for time tracking requests.
 * Approving, rejecting, and reverting appear only when `canManageRequests` is true,
 * obey live grace-period expiry, and show whose request and how much time first.
 */
export function TimeRequestDecisionBar({
  scopeKey,
  requestId,
  requesterName,
  durationSeconds,
  status,
  canManageRequests,
  canResubmit = false,
  approvedAt,
  rejectedAt,
  statusChangeGracePeriodMinutes = 0,
  now = DEFAULT_NOW,
  locale = 'en',
  onDecision,
}: TimeRequestDecisionBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [pendingDialog, setPendingDialog] = useState<PendingDialogKind>(null);
  const [reasonText, setReasonText] = useState('');
  const [reasonValidationError, setReasonValidationError] = useState<
    string | null
  >(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [graceTick, setGraceTick] = useState(0);

  const scopeRecord = `${scopeKey}::${requestId}`;
  const scopeRecordRef = useRef(scopeRecord);
  scopeRecordRef.current = scopeRecord;
  const activeKeyRef = useRef<string | null>(null);
  const dialogKindRef = useRef<PendingDialogKind>(pendingDialog);
  dialogKindRef.current = pendingDialog;

  useEffect(() => {
    activeKeyRef.current = null;
    setPendingDialog(null);
    setReasonText('');
    setReasonValidationError(null);
    setDialogError(null);
    setInlineError(null);
  }, [scopeKey, requestId, canManageRequests]);

  const decidedAt =
    status === 'approved'
      ? (approvedAt ?? null)
      : status === 'rejected'
        ? (rejectedAt ?? null)
        : null;

  useEffect(() => {
    if (
      !canManageRequests ||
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
  }, [canManageRequests, statusChangeGracePeriodMinutes, decidedAt, now]);

  const canRevert = useMemo(() => {
    void graceTick;
    if (
      !canManageRequests ||
      statusChangeGracePeriodMinutes <= 0 ||
      !decidedAt
    ) {
      return false;
    }
    return isRequestGracePeriodActive(
      decidedAt,
      statusChangeGracePeriodMinutes,
      now()
    );
  }, [
    canManageRequests,
    statusChangeGracePeriodMinutes,
    decidedAt,
    now,
    graceTick,
  ]);

  const decisionLock = useSubmitLock({
    onError: (error) => {
      if (activeKeyRef.current !== scopeRecordRef.current) return;
      const msg = extractSafeErrorMessage(error, m.commonSomethingWentWrong);
      if (dialogKindRef.current !== null) {
        setDialogError(msg);
      } else {
        setInlineError(msg);
      }
    },
  });

  const durationLabel = formatWholeSecondsDetailed(durationSeconds, locale);
  const summaryLine = formatMessage(
    m.timerRequestDecisionSummary,
    { requester: requesterName, duration: durationLabel },
    locale
  );
  const confirmDescription = formatMessage(
    m.timerRequestDecisionConfirmDescription,
    { requester: requesterName, duration: durationLabel },
    locale
  );

  const showPendingManagerActions =
    canManageRequests && Boolean(onDecision) && status === 'pending';
  const showRevertToRejected =
    canManageRequests &&
    Boolean(onDecision) &&
    status === 'approved' &&
    canRevert;
  const showRevertToApproved =
    canManageRequests &&
    Boolean(onDecision) &&
    status === 'rejected' &&
    canRevert;
  const showResubmit =
    canResubmit && Boolean(onDecision) && status === 'needs_info';

  if (
    !showPendingManagerActions &&
    !showRevertToRejected &&
    !showRevertToApproved &&
    !showResubmit
  ) {
    return null;
  }

  const executeDecision = (payload: TimeRequestDecisionPayload) => {
    if (!onDecision || decisionLock.isLocked) return;
    const submittedKey = scopeRecordRef.current;
    activeKeyRef.current = submittedKey;
    setDialogError(null);
    setInlineError(null);
    decisionLock.run(async () => {
      await onDecision(requestId, payload);
      if (scopeRecordRef.current !== submittedKey) return;
      setPendingDialog(null);
      setReasonText('');
      setReasonValidationError(null);
      setDialogError(null);
    });
  };

  const openDialog = (kind: Exclude<PendingDialogKind, null>) => {
    setReasonText('');
    setReasonValidationError(null);
    setDialogError(null);
    setPendingDialog(kind);
  };

  const handleConfirmDialog = () => {
    if (!pendingDialog) return;
    if (pendingDialog === 'approve' || pendingDialog === 'revert_approve') {
      executeDecision({ action: 'approve' });
      return;
    }
    const trimmed = reasonText.trim();
    if (trimmed.length === 0) {
      setReasonValidationError(
        pendingDialog === 'needs_info' ? m.timerInfoRequired : m.commonRequired
      );
      return;
    }
    if (trimmed.length > MAX_REQUEST_REASON_LENGTH) {
      setReasonValidationError(
        formatMessage(
          m.timerRequestReasonTooLong,
          { max: MAX_REQUEST_REASON_LENGTH },
          locale
        )
      );
      return;
    }
    setReasonValidationError(null);
    if (pendingDialog === 'needs_info') {
      executeDecision({ action: 'needs_info', needs_info_reason: trimmed });
      return;
    }
    executeDecision({ action: 'reject', rejection_reason: trimmed });
  };

  const dialogNeedsReasonInput =
    pendingDialog === 'reject' ||
    pendingDialog === 'revert_reject' ||
    pendingDialog === 'needs_info';

  const dialogTitle =
    pendingDialog === 'approve'
      ? m.timerRequestApproveConfirmTitle
      : pendingDialog === 'revert_approve'
        ? m.timerRequestRevertToApprovedTitle
        : pendingDialog === 'revert_reject'
          ? m.timerRequestRevertToRejected
          : pendingDialog === 'needs_info'
            ? m.timerRequestInfo
            : m.timerReject;

  const dialogConfirmLabel =
    pendingDialog === 'approve'
      ? m.timerApprove
      : pendingDialog === 'revert_approve'
        ? m.timerRequestRevertToApproved
        : pendingDialog === 'revert_reject'
          ? m.timerRequestRevertToRejected
          : pendingDialog === 'needs_info'
            ? m.timerSubmitInfo
            : m.timerReject;

  return (
    <View style={{ gap: theme.space['2'] }} testID="time-request-decision-bar">
      {inlineError ? (
        <Banner
          testID="time-request-decision-inline-error"
          tone="error"
          title={inlineError}
        />
      ) : null}

      {showPendingManagerActions ||
      showRevertToRejected ||
      showRevertToApproved ? (
        <Card>
          <View style={{ gap: theme.space['2'] }}>
            <Text
              testID="time-request-decision-summary"
              variant="ui-sm"
              tone="muted"
            >
              {summaryLine}
            </Text>

            {showPendingManagerActions ? (
              <View style={{ gap: theme.space['2'] }}>
                <View style={[styles.row, { gap: theme.space['2'] }]}>
                  <View style={styles.flex}>
                    <Button
                      testID="time-request-decision-approve"
                      label={m.timerApprove}
                      variant="primary"
                      disabled={decisionLock.isLocked}
                      onPress={() => openDialog('approve')}
                      fullWidth
                    />
                  </View>
                  <View style={styles.flex}>
                    <Button
                      testID="time-request-decision-reject"
                      label={m.timerReject}
                      variant="destructive"
                      disabled={decisionLock.isLocked}
                      onPress={() => openDialog('reject')}
                      fullWidth
                    />
                  </View>
                </View>
                <Button
                  testID="time-request-decision-needs-info"
                  label={m.timerRequestInfo}
                  variant="outline"
                  disabled={decisionLock.isLocked}
                  onPress={() => openDialog('needs_info')}
                  fullWidth
                />
              </View>
            ) : null}

            {showRevertToRejected ? (
              <Button
                testID="time-request-decision-revert-rejected"
                label={m.timerRequestRevertToRejected}
                variant="destructive"
                disabled={decisionLock.isLocked}
                onPress={() => openDialog('revert_reject')}
                fullWidth
              />
            ) : null}

            {showRevertToApproved ? (
              <Button
                testID="time-request-decision-revert-approved"
                label={m.timerRequestRevertToApproved}
                variant="primary"
                disabled={decisionLock.isLocked}
                onPress={() => openDialog('revert_approve')}
                fullWidth
              />
            ) : null}
          </View>
        </Card>
      ) : null}

      {showResubmit ? (
        <Button
          testID="time-request-decision-resubmit"
          label={m.timerRequestResubmit}
          variant="primary"
          loading={decisionLock.isLocked}
          disabled={decisionLock.isLocked}
          onPress={() => executeDecision({ action: 'resubmit' })}
          fullWidth
        />
      ) : null}

      <Dialog
        testID="time-request-decision-dialog"
        visible={pendingDialog !== null}
        title={dialogTitle}
        description={confirmDescription}
        confirmLabel={dialogConfirmLabel}
        cancelLabel={m.commonCancel}
        destructive={
          pendingDialog === 'reject' || pendingDialog === 'revert_reject'
        }
        confirmLoading={decisionLock.isLocked}
        onConfirm={handleConfirmDialog}
        onCancel={() => {
          if (!decisionLock.isLocked) {
            setDialogError(null);
            setPendingDialog(null);
          }
        }}
      >
        <View style={{ gap: theme.space['2'] }}>
          {dialogError ? (
            <Banner
              testID="time-request-decision-dialog-error"
              tone="error"
              title={dialogError}
            />
          ) : null}

          {dialogNeedsReasonInput ? (
            <TextField
              testID="time-request-decision-reason-input"
              placeholder={
                pendingDialog === 'needs_info'
                  ? m.timerInfoRequired
                  : m.timerRequestRejectionReason
              }
              editable={!decisionLock.isLocked}
              value={reasonText}
              errorText={reasonValidationError ?? undefined}
              onChangeText={(next) => {
                setReasonValidationError(null);
                setDialogError(null);
                setReasonText(next);
              }}
            />
          ) : null}
        </View>
      </Dialog>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaRow: {
    gap: 2,
  },
});
