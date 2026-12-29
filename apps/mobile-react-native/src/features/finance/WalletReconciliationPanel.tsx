import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  SkeletonRows,
  useSubmitLock,
  useTheme,
  type BannerTone,
  type ScreenStatus,
} from '../../ui';
import { CheckpointDetailSheet } from './CheckpointDetailSheet';
import {
  formatCheckpointDateParts,
  isCheckpointPending,
  isReviewConflictError,
  sortCheckpointsTimeline,
} from './checkpointLogic';
import { CheckpointTimelineCard } from './CheckpointTimelineCard';
import type {
  CheckpointDatePickerHandler,
  CheckpointErrorDescriber,
  CheckpointFieldErrorDescriber,
  CheckpointMutationOutcome,
  CheckpointReconcilePayload,
  CheckpointReviewTogglePayload,
  CheckpointSavePayload,
  FinanceCheckpoint,
  FinanceCheckpointCategoryOption,
  FinanceCheckpointInterval,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import { resolveErrorMessage } from './financeHelpers';
import { WalletAdjustmentSheet } from './WalletAdjustmentSheet';
import { WalletBalanceReviewSheet } from './WalletBalanceReviewSheet';

export interface WalletReconciliationPanelProps {
  /** Account + workspace scope key. Required so drafts and dialogs drop on switch. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  wallet: FinanceCheckpointWallet | null;
  currency: string;
  checkpoints: readonly FinanceCheckpoint[];
  intervals?: readonly FinanceCheckpointInterval[];
  categories?: readonly FinanceCheckpointCategoryOption[];
  categoriesLoading?: boolean;
  defaultCheckedAtIso?: string;
  defaultExpanded?: boolean;
  showAmounts?: boolean;
  canUpdateWallets?: boolean;
  canViewTransactions?: boolean;
  canCreateTransactions?: boolean;
  describeError?: CheckpointErrorDescriber;
  describeFieldErrors?: CheckpointFieldErrorDescriber;
  onPickCheckedDate?: CheckpointDatePickerHandler;
  onPickCheckedTime?: CheckpointDatePickerHandler;
  onPickCheckedAt?: CheckpointDatePickerHandler;
  onSaveCheckpoint?: (
    payload: CheckpointSavePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onDeleteCheckpoint?: (
    checkpoint: FinanceCheckpoint
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onReconcileCheckpoint?: (
    payload: CheckpointReconcilePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onToggleReview?: (
    payload: CheckpointReviewTogglePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onRetry?: () => void;
}

interface FeedbackState {
  tone: BannerTone;
  message: string;
}

export function WalletReconciliationPanel(
  props: WalletReconciliationPanelProps
) {
  return (
    <WalletReconciliationPanelContent
      key={`${props.scopeKey}:${props.wallet?.id ?? ''}`}
      {...props}
    />
  );
}

function WalletReconciliationPanelContent({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  wallet,
  currency,
  checkpoints,
  intervals = [],
  categories = [],
  categoriesLoading = false,
  defaultCheckedAtIso,
  defaultExpanded = false,
  showAmounts = false,
  canUpdateWallets = false,
  canViewTransactions = false,
  canCreateTransactions = false,
  describeError,
  describeFieldErrors,
  onPickCheckedDate,
  onPickCheckedTime,
  onPickCheckedAt,
  onSaveCheckpoint,
  onDeleteCheckpoint,
  onReconcileCheckpoint,
  onToggleReview,
  onRetry,
}: WalletReconciliationPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [editingCheckpointId, setEditingCheckpointId] = useState<string | null>(
    null
  );
  const [editingCheckpointSnapshot, setEditingCheckpointSnapshot] =
    useState<FinanceCheckpoint | null>(null);
  const [adjustingTarget, setAdjustingTarget] = useState<{
    checkpointId: string;
    checkpointSnapshot: FinanceCheckpoint;
    intervalEndCheckpointId: string | null;
    intervalSnapshot: FinanceCheckpointInterval | null;
  } | null>(null);
  const [deletingCheckpoint, setDeletingCheckpoint] =
    useState<FinanceCheckpoint | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);

  const [openedAtIso, setOpenedAtIso] = useState<string>(
    () => defaultCheckedAtIso ?? new Date().toISOString()
  );

  const scopeEpochRef = useRef(0);
  const walletId = wallet?.id ?? '';

  useEffect(() => {
    scopeEpochRef.current += 1;
    setExpanded(defaultExpanded);
    setDetailId(null);
    setReviewOpen(false);
    setEditingCheckpointId(null);
    setEditingCheckpointSnapshot(null);
    setAdjustingTarget(null);
    setDeletingCheckpoint(null);
    setFeedback(null);
  }, [scopeKey, walletId, defaultExpanded]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if (isNoPermission) {
      setDetailId(null);
      setReviewOpen(false);
      setEditingCheckpointId(null);
      setEditingCheckpointSnapshot(null);
      setAdjustingTarget(null);
      setDeletingCheckpoint(null);
      return;
    }
    if (!canUpdateWallets) {
      setReviewOpen(false);
      setEditingCheckpointId(null);
      setEditingCheckpointSnapshot(null);
      setDeletingCheckpoint(null);
    }
    if (!canCreateTransactions) {
      setAdjustingTarget(null);
    }
  }, [isNoPermission, canUpdateWallets, canCreateTransactions]);

  const deleteLock = useSubmitLock();
  const reviewLock = useSubmitLock();
  const busy = deleteLock.isLocked || reviewLock.isLocked;

  const sortedCheckpoints = useMemo(
    () => sortCheckpointsTimeline(checkpoints),
    [checkpoints]
  );

  const editingCheckpoint = useMemo(
    () =>
      editingCheckpointId
        ? (sortedCheckpoints.find((item) => item.id === editingCheckpointId) ??
          editingCheckpointSnapshot)
        : null,
    [editingCheckpointId, sortedCheckpoints, editingCheckpointSnapshot]
  );

  const adjustingCheckpoint = useMemo(
    () =>
      adjustingTarget
        ? (sortedCheckpoints.find(
            (item) => item.id === adjustingTarget.checkpointId
          ) ?? adjustingTarget.checkpointSnapshot)
        : null,
    [adjustingTarget, sortedCheckpoints]
  );

  const adjustingInterval = useMemo(
    () =>
      adjustingTarget?.intervalEndCheckpointId
        ? (intervals.find(
            (item) =>
              item.endCheckpointId === adjustingTarget.intervalEndCheckpointId
          ) ?? adjustingTarget.intervalSnapshot)
        : null,
    [adjustingTarget, intervals]
  );

  const detailCheckpoint = useMemo(
    () =>
      detailId
        ? (sortedCheckpoints.find((item) => item.id === detailId) ?? null)
        : null,
    [detailId, sortedCheckpoints]
  );

  const detailInterval = useMemo(
    () =>
      detailCheckpoint
        ? (intervals.find(
            (item) => item.endCheckpointId === detailCheckpoint.id
          ) ?? null)
        : null,
    [detailCheckpoint, intervals]
  );

  const outcomeBanner = (
    outcome: void | CheckpointMutationOutcome,
    defaultMessage: string
  ): FeedbackState => {
    switch (outcome) {
      case 'queued':
        return { tone: 'info', message: m.offlineEditQueued };
      case 'failed':
        return { tone: 'error', message: m.offlineEditFailed };
      case 'conflict':
        return { tone: 'warning', message: m.offlineEditConflict };
      case 'clean':
        return {
          tone: 'info',
          message: m.financeCheckpointsReconciliationClean,
        };
      case 'created':
        return {
          tone: 'success',
          message: m.financeCheckpointsReconciliationCreated,
        };
      default:
        return { tone: 'success', message: defaultMessage };
    }
  };

  const formatCheckedAt = (checkpoint: FinanceCheckpoint): string =>
    checkpoint.checkedAtLabel ??
    formatCheckpointDateParts(checkpoint.checkedAt, locale)?.dateTimeLabel ??
    checkpoint.checkedAt;

  const formatIntervalRange = (interval: FinanceCheckpointInterval): string => {
    const start =
      interval.startCheckedAtLabel ??
      formatCheckpointDateParts(interval.startCheckedAt, locale)
        ?.dateTimeLabel ??
      interval.startCheckedAt;
    const end =
      interval.endCheckedAtLabel ??
      formatCheckpointDateParts(interval.endCheckedAt, locale)?.dateTimeLabel ??
      interval.endCheckedAt;
    return formatMessage(
      m.financeCheckpointsIntervalRange,
      { start, end },
      locale
    );
  };

  if (isNoPermission) {
    return (
      <EmptyState
        testID="reconciliation-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.financeNoAccessTitle}
        description={m.financeNoAccessBody}
      />
    );
  }

  const hasSavedContent = sortedCheckpoints.length > 0;
  const walletName = wallet?.name ?? m.financeWallet;
  const effectiveCurrency = (currency || wallet?.currency || '')
    .trim()
    .toUpperCase();

  const handleSaveCheckpoint = async (payload: CheckpointSavePayload) => {
    if (!onSaveCheckpoint || !canUpdateWallets) return;
    const epoch = scopeEpochRef.current;
    const outcome = await onSaveCheckpoint(payload);
    if (scopeEpochRef.current !== epoch) return;
    setFeedback(outcomeBanner(outcome, m.financeCheckpointsSaved));
  };

  const handleConfirmDelete = () => {
    if (!deletingCheckpoint || !onDeleteCheckpoint || !canUpdateWallets) return;
    const target = deletingCheckpoint;
    const epoch = scopeEpochRef.current;
    setFeedback(null);
    deleteLock.run(async () => {
      try {
        const outcome = await onDeleteCheckpoint(target);
        if (scopeEpochRef.current !== epoch) return;
        setDeletingCheckpoint(null);
        setFeedback(outcomeBanner(outcome, m.financeCheckpointsDeleted));
      } catch (error: unknown) {
        if (scopeEpochRef.current !== epoch) return;
        setDeletingCheckpoint(null);
        setFeedback({
          tone: 'error',
          message: resolveErrorMessage(
            error,
            describeError,
            m.commonSomethingWentWrong
          ),
        });
      }
    });
  };

  const handleToggleReview = (checkpoint: FinanceCheckpoint) => {
    if (
      !onToggleReview ||
      !canUpdateWallets ||
      !canViewTransactions ||
      isCheckpointPending(checkpoint)
    ) {
      return;
    }
    const epoch = scopeEpochRef.current;
    setFeedback(null);
    reviewLock.run(async () => {
      try {
        await onToggleReview({
          walletId: checkpoint.walletId,
          checkpointId: checkpoint.id,
          reviewed: checkpoint.reviewedAt == null,
          expectedUpdatedAt: checkpoint.updatedAt,
        });
        if (scopeEpochRef.current !== epoch) return;
        setDetailId(null);
      } catch (error: unknown) {
        if (scopeEpochRef.current !== epoch) return;
        setDetailId(null);
        setFeedback(
          isReviewConflictError(error)
            ? { tone: 'warning', message: m.financeCheckpointReviewChanged }
            : {
                tone: 'error',
                message: resolveErrorMessage(
                  error,
                  describeError,
                  m.commonSomethingWentWrong
                ),
              }
        );
      }
    });
  };

  const handleReconcile = async (payload: CheckpointReconcilePayload) => {
    if (!onReconcileCheckpoint || !canCreateTransactions) return;
    const epoch = scopeEpochRef.current;
    const outcome = await onReconcileCheckpoint(payload);
    if (scopeEpochRef.current !== epoch) return;
    setFeedback(
      outcomeBanner(outcome, m.financeCheckpointsReconciliationCreated)
    );
  };

  const renderBody = () => {
    if (status === 'loading' && !(offline && hasSavedContent)) {
      return (
        <SkeletonRows
          testID="reconciliation-loading"
          count={3}
          loadingLabel={m.commonLoading}
        />
      );
    }

    if (status === 'error' && !hasSavedContent) {
      return offline ? (
        <EmptyState
          testID="reconciliation-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : (
        <ErrorState
          testID="reconciliation-error"
          title={m.commonSomethingWentWrong}
          description={errorDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (sortedCheckpoints.length === 0) {
      return offline ? (
        <EmptyState
          testID="reconciliation-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : (
        <Card>
          <EmptyState
            testID="reconciliation-empty"
            icon="checkmark-done-outline"
            tone="blue"
            title={m.financeCheckpointsNoCheckpoint}
            description={m.financeCheckpointsNoCheckpointDetail}
          />
        </Card>
      );
    }

    return (
      <CheckpointTimelineCard
        checkpoints={sortedCheckpoints}
        expanded={expanded}
        showAmounts={showAmounts}
        locale={locale}
        disabled={busy}
        formatCheckedAt={formatCheckedAt}
        onToggleExpanded={() => setExpanded((prev) => !prev)}
        onSelectCheckpoint={(checkpoint) => setDetailId(checkpoint.id)}
      />
    );
  };

  const deleteConfirmDescription = deletingCheckpoint
    ? formatMessage(
        m.financeCheckpointsDeleteConfirmWithWallet,
        {
          date: formatCheckedAt(deletingCheckpoint),
          wallet: walletName,
        },
        locale
      )
    : m.financeCheckpointsDeleteDescription;

  const effectiveErrorBanner =
    errorBanner ??
    (status === 'error' && hasSavedContent
      ? (errorDescription ?? m.commonSomethingWentWrong)
      : null);

  return (
    <View
      style={{ gap: theme.space['3'] }}
      testID="wallet-reconciliation-panel"
    >
      {offline && hasSavedContent ? (
        <Banner
          testID="reconciliation-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      {effectiveErrorBanner ? (
        <Banner
          testID="reconciliation-error-banner"
          tone="error"
          title={effectiveErrorBanner}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      {feedback ? (
        <Banner
          testID="reconciliation-feedback-banner"
          tone={feedback.tone}
          title={feedback.message}
        />
      ) : null}

      {canUpdateWallets && onSaveCheckpoint && wallet ? (
        <Button
          testID="checkpoint-reconcile-button"
          label={m.financeCheckpointsReconcile}
          variant="secondary"
          disabled={busy}
          onPress={() => {
            setOpenedAtIso(defaultCheckedAtIso ?? new Date().toISOString());
            setEditingCheckpointId(null);
            setEditingCheckpointSnapshot(null);
            setReviewOpen(true);
          }}
          fullWidth
        />
      ) : null}

      {renderBody()}

      <CheckpointDetailSheet
        checkpoint={detailCheckpoint}
        interval={detailInterval}
        checkedAtLabel={
          detailCheckpoint ? formatCheckedAt(detailCheckpoint) : ''
        }
        intervalRangeLabel={
          detailInterval ? formatIntervalRange(detailInterval) : null
        }
        showAmounts={showAmounts}
        locale={locale}
        reviewLoading={reviewLock.isLocked}
        canUpdateWallets={canUpdateWallets}
        canViewTransactions={canViewTransactions}
        canCreateTransactions={canCreateTransactions}
        hasSaveHandler={Boolean(onSaveCheckpoint)}
        hasDeleteHandler={Boolean(onDeleteCheckpoint)}
        hasReconcileHandler={Boolean(onReconcileCheckpoint)}
        hasToggleReviewHandler={Boolean(onToggleReview)}
        onClose={() => setDetailId(null)}
        onToggleReview={handleToggleReview}
        onEdit={(target) => {
          setDetailId(null);
          setOpenedAtIso(defaultCheckedAtIso ?? new Date().toISOString());
          setEditingCheckpointId(target.id);
          setEditingCheckpointSnapshot(target);
          setReviewOpen(true);
        }}
        onDelete={(target) => {
          setDetailId(null);
          setDeletingCheckpoint(target);
        }}
        onAdjustCheckpoint={(target) => {
          setDetailId(null);
          setAdjustingTarget({
            checkpointId: target.id,
            checkpointSnapshot: target,
            intervalEndCheckpointId: null,
            intervalSnapshot: null,
          });
        }}
        onAdjustInterval={(target, targetInterval) => {
          setDetailId(null);
          setAdjustingTarget({
            checkpointId: target.id,
            checkpointSnapshot: target,
            intervalEndCheckpointId: targetInterval.endCheckpointId,
            intervalSnapshot: targetInterval,
          });
        }}
      />

      <WalletBalanceReviewSheet
        scopeKey={scopeKey}
        visible={reviewOpen}
        wallet={wallet}
        currency={effectiveCurrency}
        checkpoint={editingCheckpoint}
        defaultCheckedAtIso={defaultCheckedAtIso ?? openedAtIso}
        showAmounts={showAmounts}
        locale={locale}
        describeError={describeError}
        describeFieldErrors={describeFieldErrors}
        onPickCheckedDate={onPickCheckedDate}
        onPickCheckedTime={onPickCheckedTime}
        onPickCheckedAt={onPickCheckedAt}
        onSave={handleSaveCheckpoint}
        onClose={() => {
          setReviewOpen(false);
          setEditingCheckpointId(null);
          setEditingCheckpointSnapshot(null);
        }}
      />

      <WalletAdjustmentSheet
        scopeKey={scopeKey}
        visible={adjustingTarget !== null}
        wallet={wallet}
        checkpoint={adjustingCheckpoint}
        interval={adjustingInterval}
        categories={categories}
        categoriesLoading={categoriesLoading}
        showAmounts={showAmounts}
        locale={locale}
        describeError={describeError}
        describeFieldErrors={describeFieldErrors}
        onConfirmReconcile={handleReconcile}
        onClose={() => setAdjustingTarget(null)}
      />

      <Dialog
        visible={deletingCheckpoint !== null}
        title={m.financeCheckpointsDelete}
        description={deleteConfirmDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleteLock.isLocked) setDeletingCheckpoint(null);
        }}
        testID="checkpoint-delete-dialog"
      />
    </View>
  );
}
