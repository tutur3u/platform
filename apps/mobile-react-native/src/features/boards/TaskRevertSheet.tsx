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
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { TaskRevertDiffList } from './TaskRevertDiffList';
import {
  buildRevertFieldDiffs,
  failureMessageForKind,
  orderSelectedRevertFields,
  resolveActionFailureMessage,
} from './taskHistoryLogic';
import type {
  TaskHistoryActionReturn,
  TaskHistoryFailureKind,
  TaskRevertCurrentState,
  TaskRevertField,
  TaskSnapshot,
} from './taskHistoryTypes';

export interface TaskRevertSheetProps {
  /** Account + workspace identity; changing it closes the sheet and drops state. */
  scopeKey: string;
  taskId: string;
  visible: boolean;
  historyId: string | null;
  /** History entry ID that `snapshot` belongs to; prevents stale snapshots from another entry. */
  snapshotHistoryId: string | null;
  status: ScreenStatus;
  currentTask: TaskRevertCurrentState | null;
  snapshot: TaskSnapshot | null;
  canRevert: boolean;
  onClose: () => void;
  locale?: Locale;
  offline?: boolean;
  loadFailure?: TaskHistoryFailureKind | null;
  errorBanner?: string | null;
  reverting?: boolean;
  onRetry?: () => void;
  onRevert?: (
    historyId: string,
    fields: readonly TaskRevertField[]
  ) => TaskHistoryActionReturn;
  onReverted?: () => void;
}

/**
 * Snapshot diff and revert sheet matching Flutter's `TaskRevertSheet`.
 * Displays every changed field with exact `from -> to` values, asks for
 * confirmation listing the chosen changes first, and leaves nothing looking
 * reverted if the server refuses or fails the request.
 */
export function TaskRevertSheet(props: TaskRevertSheetProps) {
  const { scopeKey, taskId, visible, historyId, onClose } = props;
  const scopeTaskKey = `${scopeKey}\u0000${taskId}`;
  const prevScopeTaskRef = useRef(scopeTaskKey);

  useEffect(() => {
    if (prevScopeTaskRef.current !== scopeTaskKey) {
      prevScopeTaskRef.current = scopeTaskKey;
      if (visible) {
        onClose();
      }
    }
  }, [scopeTaskKey, visible, onClose]);

  const contextKey = `${scopeTaskKey}\u0000${historyId ?? ''}`;
  return <TaskRevertSheetInner key={contextKey} {...props} />;
}

function TaskRevertSheetInner({
  visible,
  historyId,
  snapshotHistoryId,
  status,
  currentTask,
  snapshot,
  canRevert,
  onClose,
  locale = 'en',
  offline = false,
  loadFailure = null,
  errorBanner = null,
  reverting = false,
  onRetry,
  onRevert,
  onReverted,
}: TaskRevertSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const snapshotMatchesHistory =
    historyId !== null &&
    snapshotHistoryId !== null &&
    snapshotHistoryId === historyId;

  const effectiveStatus: ScreenStatus =
    status === 'no-permission'
      ? 'no-permission'
      : status === 'loading'
        ? 'loading'
        : status === 'error'
          ? snapshotHistoryId !== null && snapshotHistoryId !== historyId
            ? 'loading'
            : 'error'
          : !snapshotMatchesHistory
            ? 'loading'
            : status;

  const diffs = useMemo(() => {
    if (
      effectiveStatus !== 'ready' ||
      !snapshotMatchesHistory ||
      !snapshot ||
      !currentTask
    ) {
      return [];
    }
    return buildRevertFieldDiffs(snapshot, currentTask, locale);
  }, [effectiveStatus, snapshotMatchesHistory, snapshot, currentTask, locale]);

  const [selected, setSelected] = useState<ReadonlySet<TaskRevertField>>(() =>
    effectiveStatus === 'ready' && snapshotMatchesHistory
      ? new Set(diffs.map((d) => d.field))
      : new Set()
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revertError, setRevertError] = useState<string | null>(null);
  const initializedSelectionRef = useRef(
    effectiveStatus === 'ready' && snapshotMatchesHistory && diffs.length > 0
  );
  const mountedRef = useRef(true);
  const revertLock = useSubmitLock({ locked: reverting });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (
      effectiveStatus === 'ready' &&
      snapshotMatchesHistory &&
      diffs.length > 0 &&
      !initializedSelectionRef.current
    ) {
      initializedSelectionRef.current = true;
      setSelected(new Set(diffs.map((d) => d.field)));
    }
  }, [effectiveStatus, snapshotMatchesHistory, diffs]);

  const activeDiffFields = useMemo(
    () => new Set(diffs.map((d) => d.field)),
    [diffs]
  );

  const effectiveSelected = useMemo(() => {
    const next = new Set<TaskRevertField>();
    for (const field of selected) {
      if (activeDiffFields.has(field)) {
        next.add(field);
      }
    }
    return next;
  }, [selected, activeDiffFields]);

  const orderedSelectedFields = useMemo(
    () => orderSelectedRevertFields(effectiveSelected),
    [effectiveSelected]
  );

  const selectedDiffs = useMemo(
    () => diffs.filter((d) => effectiveSelected.has(d.field)),
    [diffs, effectiveSelected]
  );

  useEffect(() => {
    if (
      confirmOpen &&
      (!canRevert || effectiveStatus !== 'ready' || selectedDiffs.length === 0)
    ) {
      setConfirmOpen(false);
    }
  }, [canRevert, effectiveStatus, selectedDiffs.length, confirmOpen]);

  const allSelected =
    diffs.length > 0 && effectiveSelected.size === diffs.length;

  const toggleField = (field: TaskRevertField) => {
    if (!canRevert || revertLock.isLocked) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(field)) {
        next.delete(field);
      } else {
        next.add(field);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (!canRevert || revertLock.isLocked) return;
    setSelected(allSelected ? new Set() : new Set(diffs.map((d) => d.field)));
  };

  const handleConfirmRevert = () => {
    if (
      effectiveStatus !== 'ready' ||
      !snapshotMatchesHistory ||
      !canRevert ||
      !onRevert ||
      !historyId ||
      orderedSelectedFields.length === 0 ||
      offline
    ) {
      return;
    }
    const targetHistoryId = historyId;
    const targetFields = orderedSelectedFields;
    setRevertError(null);
    revertLock.run(async () => {
      try {
        const result = await onRevert(targetHistoryId, targetFields);
        if (!mountedRef.current) return;
        const failure = resolveActionFailureMessage(
          result,
          false,
          m.taskCollabRevertFailed,
          locale
        );
        if (failure !== null) {
          setConfirmOpen(false);
          setRevertError(failure);
          return;
        }
        setConfirmOpen(false);
        setRevertError(null);
        onReverted?.();
        onClose();
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setConfirmOpen(false);
        setRevertError(
          resolveActionFailureMessage(
            error,
            true,
            m.taskCollabRevertFailed,
            locale
          )
        );
      }
    });
  };

  const showSubmitFooter =
    effectiveStatus === 'ready' &&
    snapshotMatchesHistory &&
    diffs.length > 0 &&
    canRevert &&
    Boolean(onRevert) &&
    historyId !== null;

  const renderBody = () => {
    if (effectiveStatus === 'no-permission') {
      return (
        <View testID="task-revert-no-permission">
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={m.screenNoPermissionTitle}
            description={m.taskCollabForbidden}
          />
        </View>
      );
    }

    if (effectiveStatus === 'loading') {
      return (
        <View testID="task-revert-loading">
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        </View>
      );
    }

    if (effectiveStatus === 'error') {
      if (offline || loadFailure === 'offline') {
        return (
          <View testID="task-revert-offline">
            <EmptyState
              icon="cloud-offline-outline"
              tone="orange"
              title={m.screenOfflineTitle}
              description={m.taskCollabOffline}
              actionLabel={onRetry ? m.commonRetry : undefined}
              onAction={onRetry}
            />
          </View>
        );
      }
      const message = loadFailure
        ? failureMessageForKind(
            loadFailure,
            m.taskCollabSnapshotLoadFailed,
            locale
          )
        : m.taskCollabSnapshotLoadFailed;
      const canRetry = loadFailure !== 'forbidden' && Boolean(onRetry);
      return (
        <View testID="task-revert-load-error">
          <ErrorState
            title={message}
            retryLabel={canRetry ? m.commonRetry : undefined}
            onRetry={canRetry ? onRetry : undefined}
          />
        </View>
      );
    }

    if (effectiveStatus === 'empty' || diffs.length === 0) {
      if (offline && !snapshot) {
        return (
          <View testID="task-revert-offline">
            <EmptyState
              icon="cloud-offline-outline"
              tone="orange"
              title={m.screenOfflineTitle}
              description={m.taskCollabOffline}
              actionLabel={onRetry ? m.commonRetry : undefined}
              onAction={onRetry}
            />
          </View>
        );
      }
      return (
        <Card testID="task-revert-no-changes">
          <Text variant="body-sm" tone="muted" align="center">
            {m.taskCollabNoChanges}
          </Text>
        </Card>
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="task-revert-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.taskCollabOffline}
          />
        ) : null}
        {errorBanner ? (
          <Banner
            testID="task-revert-prop-error"
            tone="error"
            title={errorBanner}
          />
        ) : null}
        {revertError ? (
          <Banner testID="task-revert-error" tone="error" title={revertError} />
        ) : null}

        <TaskRevertDiffList
          diffs={diffs}
          selected={effectiveSelected}
          canRevert={canRevert}
          locked={revertLock.isLocked}
          locale={locale}
          onToggleField={toggleField}
          onToggleAll={toggleAll}
        />
      </View>
    );
  };

  const revertButtonLabel = revertLock.isLocked
    ? m.taskCollabReverting
    : formatMessage(
        m.taskCollabRevertSelected,
        { count: orderedSelectedFields.length },
        locale
      );

  return (
    <>
      <Sheet
        testID="task-revert-sheet"
        visible={visible}
        onClose={onClose}
        title={m.taskCollabSnapshotTitle}
        closeLabel={m.commonClose}
        dismissDisabled={revertLock.isLocked}
        footer={
          showSubmitFooter ? (
            <Button
              testID="task-revert-submit"
              label={revertButtonLabel}
              variant="primary"
              loading={revertLock.isLocked}
              disabled={
                orderedSelectedFields.length === 0 ||
                revertLock.isLocked ||
                offline
              }
              onPress={() => {
                setRevertError(null);
                setConfirmOpen(true);
              }}
              fullWidth
            />
          ) : undefined
        }
      >
        {renderBody()}
      </Sheet>

      <Dialog
        testID="task-revert-confirm-dialog"
        visible={
          visible &&
          effectiveStatus === 'ready' &&
          snapshotMatchesHistory &&
          canRevert &&
          confirmOpen &&
          selectedDiffs.length > 0
        }
        title={m.taskCollabRevertConfirmTitle}
        description={m.taskCollabRevertWarning}
        confirmLabel={revertButtonLabel}
        cancelLabel={m.commonCancel}
        confirmLoading={revertLock.isLocked}
        onCancel={() => {
          if (!revertLock.isLocked) {
            setConfirmOpen(false);
          }
        }}
        onConfirm={handleConfirmRevert}
      >
        <View style={{ gap: theme.space['1.5'] }}>
          {selectedDiffs.map((diff) => (
            <Text
              key={diff.field}
              testID={`task-revert-confirm-${diff.wireField}`}
              variant="body-sm"
            >
              {`${diff.label}: ${diff.fromValue} → ${diff.toValue}`}
            </Text>
          ))}
        </View>
      </Dialog>
    </>
  );
}
