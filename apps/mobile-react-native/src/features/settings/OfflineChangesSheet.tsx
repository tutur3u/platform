import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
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
import type {
  OfflineDependencyIssue,
  PendingOfflineChange,
} from './partsTypes';

export interface OfflineChangesSheetProps {
  /** Required account + workspace key; changing it closes dialogs, clears errors, and ignores late actions. */
  scopeKey: string;
  visible: boolean;
  status: ScreenStatus;
  records: readonly PendingOfflineChange[];
  offline?: boolean;
  locale?: Locale;
  onRetryChange: (id: string) => void | Promise<void>;
  onDiscardChange: (id: string) => void | Promise<void>;
  onRetryLoad?: () => void;
  onClose: () => void;
}

function dependencyDiagnostic(
  issue: OfflineDependencyIssue,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (issue) {
    case 'waiting':
      return m.offlineDependencyWaiting;
    case 'missing':
      return m.offlineDependencyMissing;
    case 'cycle':
      return m.offlineDependencyCycle;
    case 'ambiguous':
      return m.offlineDependencyAmbiguous;
    case 'invalidPayload':
      return m.offlineDependencyInvalid;
    case 'contractUnavailable':
      return m.offlineDependencyContract;
  }
}

export function OfflineChangesSheet({
  scopeKey,
  visible,
  status,
  records,
  offline = false,
  locale = 'en',
  onRetryChange,
  onDiscardChange,
  onRetryLoad,
  onClose,
}: OfflineChangesSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [discardTarget, setDiscardTarget] =
    useState<PendingOfflineChange | null>(null);
  const [conflictTarget, setConflictTarget] =
    useState<PendingOfflineChange | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const prevScopeRef = useRef(scopeKey);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    generationRef.current += 1;
    setDiscardTarget(null);
    setConflictTarget(null);
    setActionError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (!visible || status === 'no-permission') {
      setDiscardTarget(null);
      setConflictTarget(null);
      setActionError(null);
    }
  }, [visible, status]);

  const submitLock = useSubmitLock();

  const runRetry = useCallback(
    (record: PendingOfflineChange) => {
      submitLock.run(async () => {
        const generation = ++generationRef.current;
        setActionError(null);
        try {
          await onRetryChange(record.id);
          if (mountedRef.current && generationRef.current === generation) {
            setConflictTarget(null);
          }
        } catch {
          if (mountedRef.current && generationRef.current === generation) {
            setConflictTarget(null);
            setActionError(m.commonSomethingWentWrong);
          }
        }
      });
    },
    [m.commonSomethingWentWrong, onRetryChange, submitLock]
  );

  const handlePressRetry = useCallback(
    (record: PendingOfflineChange) => {
      if (submitLock.isLocked) return;
      if (record.status === 'conflict') {
        setConflictTarget(record);
        return;
      }
      runRetry(record);
    },
    [runRetry, submitLock.isLocked]
  );

  const handleConfirmDiscard = useCallback(() => {
    const target = discardTarget;
    if (!target) return;
    submitLock.run(async () => {
      const generation = ++generationRef.current;
      setActionError(null);
      try {
        await onDiscardChange(target.id);
        if (mountedRef.current && generationRef.current === generation) {
          setDiscardTarget(null);
        }
      } catch {
        if (mountedRef.current && generationRef.current === generation) {
          setDiscardTarget(null);
          setActionError(m.commonSomethingWentWrong);
        }
      }
    });
  }, [discardTarget, m.commonSomethingWentWrong, onDiscardChange, submitLock]);

  const discardDescription = formatMessage(
    m.offlineDiscardChangeCountWarning,
    { total: Math.max(1, records.length) },
    locale
  );

  return (
    <>
      <Sheet
        testID="offline-changes-sheet"
        visible={visible}
        onClose={() => {
          if (!submitLock.isLocked) onClose();
        }}
        title={m.offlineChangesTitle}
        closeLabel={m.commonClose}
        dismissDisabled={submitLock.isLocked}
      >
        <View style={{ gap: theme.space['3'] }}>
          {status === 'no-permission' ? (
            <EmptyState
              icon="lock-closed-outline"
              tone="gray"
              title={m.screenNoPermissionTitle}
              description={m.screenNoPermissionDescription}
            />
          ) : status === 'loading' ? (
            <SkeletonRows count={3} loadingLabel={m.commonLoading} />
          ) : status === 'error' && records.length === 0 ? (
            <ErrorState
              title={m.commonSomethingWentWrong}
              retryLabel={onRetryLoad ? m.commonRetry : undefined}
              onRetry={onRetryLoad}
            />
          ) : (
            <>
              {offline ? (
                <Banner
                  testID="offline-changes-offline-banner"
                  tone="offline"
                  title={m.screenOfflineTitle}
                  description={m.screenOfflineDescription}
                />
              ) : null}

              {actionError ? (
                <Banner
                  testID="offline-changes-error-banner"
                  tone="error"
                  title={actionError}
                />
              ) : null}

              {records.length === 0 ? (
                <EmptyState
                  icon="checkmark-circle-outline"
                  tone="green"
                  title={m.offlineChangesEmpty}
                />
              ) : (
                records.map((record) => {
                  const statusLabel =
                    record.status === 'queued'
                      ? record.syncing
                        ? m.offlineEditSyncing
                        : m.offlineEditQueued
                      : record.status === 'conflict'
                        ? m.offlineEditConflict
                        : m.offlineEditFailed;

                  const diagnostic = record.dependencyIssue
                    ? dependencyDiagnostic(record.dependencyIssue, locale)
                    : (record.lastError ?? null);

                  const isQueued = record.status === 'queued';

                  return (
                    <Card
                      key={record.id}
                      testID={`offline-change-card-${record.id}`}
                    >
                      <View style={{ gap: theme.space['2'] }}>
                        <View style={styles.cardHeader}>
                          <Text variant="ui" style={styles.cardTitle}>
                            {record.isMailSettings
                              ? m.mailSettings
                              : record.feature}
                          </Text>
                          <Badge
                            label={statusLabel}
                            tone={isQueued ? 'blue' : 'destructive'}
                            calm
                          />
                        </View>

                        {diagnostic ? (
                          <Text
                            variant="body-sm"
                            tone="muted"
                            numberOfLines={3}
                          >
                            {diagnostic}
                          </Text>
                        ) : null}

                        <View
                          style={[
                            styles.cardActions,
                            { gap: theme.space['2'] },
                          ]}
                        >
                          <Button
                            testID={`offline-change-discard-${record.id}`}
                            label={m.offlineChangesDiscard}
                            variant="ghost"
                            size="sm"
                            disabled={
                              Boolean(record.syncing) || submitLock.isLocked
                            }
                            onPress={() => setDiscardTarget(record)}
                          />
                          {record.canRetry && record.status !== 'queued' ? (
                            <Button
                              testID={`offline-change-retry-${record.id}`}
                              label={m.offlineChangesRetry}
                              variant="outline"
                              size="sm"
                              disabled={submitLock.isLocked}
                              onPress={() => handlePressRetry(record)}
                            />
                          ) : null}
                        </View>
                      </View>
                    </Card>
                  );
                })
              )}
            </>
          )}
        </View>
      </Sheet>

      <Dialog
        testID="offline-change-discard-dialog"
        visible={discardTarget !== null && visible}
        title={m.offlineChangesDiscard}
        description={discardDescription}
        confirmLabel={m.offlineChangesDiscard}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={submitLock.isLocked}
        onConfirm={handleConfirmDiscard}
        onCancel={() => setDiscardTarget(null)}
      />

      <Dialog
        testID="offline-change-conflict-dialog"
        visible={conflictTarget !== null && visible}
        title={m.offlineEditConflict}
        description={m.offlineChangesReview}
        confirmLabel={m.offlineChangesRetry}
        cancelLabel={m.commonCancel}
        confirmLoading={submitLock.isLocked}
        onConfirm={() => {
          if (conflictTarget) runRetry(conflictTarget);
        }}
        onCancel={() => setConflictTarget(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    flex: 1,
  },
  cardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
  },
});
