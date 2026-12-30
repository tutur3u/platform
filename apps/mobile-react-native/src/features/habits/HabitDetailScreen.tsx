import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Section,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import type {
  HabitDetailTab,
  HabitEntryItem,
  HabitStreakActionPayload,
  HabitTrackerDetail,
} from './types';

export interface HabitDetailScreenProps {
  status: ScreenStatus;
  /** Account and workspace scope key; changing it resets tabs, dialogs, and errors. */
  scopeKey: string;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  tracker: HabitTrackerDetail | null;
  isPersonalWorkspace?: boolean;
  canManage?: boolean;
  onLogEntry?: () => void;
  onEditTracker?: () => void;
  onArchiveTracker?: (trackerId: string) => void | Promise<void>;
  onEditEntry?: (entryId: string) => void;
  onDeleteEntry?: (entryId: string) => void | Promise<void>;
  onStreakAction?: (payload: HabitStreakActionPayload) => void | Promise<void>;
  onBack?: () => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Shown under the entries, for example that there are older ones. */
  entriesNotice?: string | null;
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return fallback;
}

export function HabitDetailScreen({
  status,
  scopeKey,
  offline = false,
  errorBanner,
  locale = 'en',
  tracker,
  isPersonalWorkspace = false,
  canManage = true,
  onLogEntry,
  onEditTracker,
  onArchiveTracker,
  onEditEntry,
  onDeleteEntry,
  onStreakAction,
  onBack,
  refreshing = false,
  onRefresh,
  onRetry,
  errorDescription,
  entriesNotice,
}: HabitDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isNoPermission = status === 'no-permission';
  const scopeToken = `${scopeKey}::${tracker?.id ?? 'none'}`;
  const scopeTokenRef = useRef(scopeToken);
  scopeTokenRef.current = scopeToken;
  const lastActionTokenRef = useRef(scopeToken);
  const lastActionTargetRef = useRef<'screen' | 'dialog'>('screen');

  const [activeTab, setActiveTab] = useState<HabitDetailTab>('overview');
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [deletingEntry, setDeletingEntry] = useState<HabitEntryItem | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab('overview');
    setConfirmArchiveOpen(false);
    setDeletingEntry(null);
    setActionError(null);
    setDialogError(null);
  }, [scopeKey, tracker?.id]);

  useEffect(() => {
    if (!canManage || isNoPermission) {
      setConfirmArchiveOpen(false);
      setDeletingEntry(null);
      setDialogError(null);
    }
  }, [canManage, isNoPermission]);

  const actionLock = useSubmitLock({
    onError: (error) => {
      if (lastActionTokenRef.current !== scopeTokenRef.current) return;
      const message = resolveErrorMessage(error, m.commonSomethingWentWrong);
      if (lastActionTargetRef.current === 'dialog') {
        setDialogError(message);
      } else {
        setActionError(message);
      }
    },
  });

  const tabs = useMemo<readonly TabItem<HabitDetailTab>[]>(() => {
    const base: TabItem<HabitDetailTab>[] = [
      { key: 'overview', label: m.habitsOverviewTab },
      { key: 'entries', label: m.habitsEntriesTab },
    ];
    if (!isPersonalWorkspace) {
      base.push({ key: 'leaderboard', label: m.habitsLeaderboardTab });
    }
    return base;
  }, [isPersonalWorkspace, m]);

  const effectiveTab: HabitDetailTab =
    isPersonalWorkspace && activeTab === 'leaderboard' ? 'overview' : activeTab;

  const recoveryPeriodStart = tracker?.recoveryPeriodStart?.trim() ?? '';
  const showRecoverySection =
    canManage &&
    Boolean(onStreakAction) &&
    recoveryPeriodStart.length > 0 &&
    Boolean(tracker?.canRepairStreak || tracker?.canUseFreeze);

  const runScopedAction = (
    target: 'screen' | 'dialog',
    action: (runToken: string) => void | Promise<void>
  ) => {
    const runToken = scopeTokenRef.current;
    lastActionTokenRef.current = runToken;
    lastActionTargetRef.current = target;
    if (target === 'dialog') {
      setDialogError(null);
    } else {
      setActionError(null);
    }
    actionLock.run(() => action(runToken));
  };

  return (
    <Screen
      title={isNoPermission ? m.habitsTitle : (tracker?.name ?? m.habitsTitle)}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && canManage && tracker ? (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            {onEditTracker ? (
              <IconButton
                testID="habit-detail-edit"
                icon="create-outline"
                variant="surface"
                accessibilityLabel={m.habitsEditTrackerAction}
                onPress={onEditTracker}
              />
            ) : null}
            {onArchiveTracker ? (
              <IconButton
                testID="habit-detail-archive"
                icon="archive-outline"
                variant="destructive"
                accessibilityLabel={m.habitsArchiveTrackerAction}
                disabled={actionLock.isLocked}
                onPress={() => {
                  setDialogError(null);
                  setConfirmArchiveOpen(true);
                }}
              />
            ) : null}
          </View>
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={tracker !== null}
        errorBanner={errorBanner}
        emptyIcon="checkmark-circle-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.habitsEmptyTitle,
          errorTitle: m.habitsLoadError,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {tracker ? (
          <ScrollView
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['4'],
            }}
          >
            {actionError ? <Banner title={actionError} tone="error" /> : null}

            <Tabs<HabitDetailTab>
              testID="habit-detail-tabs"
              value={effectiveTab}
              onChange={setActiveTab}
              items={tabs}
            />

            {effectiveTab === 'overview' ? (
              <View style={{ gap: theme.space['3'] }}>
                {tracker.description ? (
                  <Text variant="body" tone="muted">
                    {tracker.description}
                  </Text>
                ) : null}

                <Card testID="habit-detail-metrics">
                  <View style={{ gap: theme.space['3'] }}>
                    <View style={styles.rowBetween}>
                      <Text variant="ui">{tracker.todayProgressLabel}</Text>
                      <Badge
                        label={
                          tracker.targetMet
                            ? m.habitsMetricMet
                            : m.habitsMetricPending
                        }
                        tone={tracker.targetMet ? 'green' : 'orange'}
                      />
                    </View>
                    <View
                      style={[styles.rowBetween, { gap: theme.space['2'] }]}
                    >
                      {tracker.currentStreakLabel ? (
                        <View style={styles.flex}>
                          <Text variant="small" tone="muted">
                            {m.habitsCurrentStreak}
                          </Text>
                          <Text variant="ui-sm">
                            {tracker.currentStreakLabel}
                          </Text>
                        </View>
                      ) : null}
                      <View style={styles.flex}>
                        <Text variant="small" tone="muted">
                          {m.habitsBestStreak}
                        </Text>
                        <Text variant="ui-sm">{tracker.bestStreakLabel}</Text>
                      </View>
                      <View style={styles.flex}>
                        <Text variant="small" tone="muted">
                          {m.habitsConsistencyLabel}
                        </Text>
                        <Text variant="ui-sm">{tracker.consistencyLabel}</Text>
                      </View>
                    </View>
                  </View>
                </Card>

                {canManage && onLogEntry ? (
                  <Button
                    testID="habit-detail-log"
                    label={m.habitsLogEntryAction}
                    variant="primary"
                    onPress={onLogEntry}
                    fullWidth
                  />
                ) : null}

                {showRecoverySection && onStreakAction ? (
                  <Section
                    title={m.habitsRecoveryWindowTitle}
                    description={m.habitsRecoveryWindowDescription}
                  >
                    <View style={[styles.row, { gap: theme.space['2'] }]}>
                      {tracker.canRepairStreak ? (
                        <View style={styles.flex}>
                          <Button
                            testID="habit-repair-streak"
                            label={m.habitsRepairStreakAction}
                            variant="outline"
                            disabled={actionLock.isLocked}
                            onPress={() =>
                              runScopedAction('screen', () =>
                                onStreakAction({
                                  actionType: 'repair',
                                  periodStart: recoveryPeriodStart,
                                })
                              )
                            }
                            fullWidth
                          />
                        </View>
                      ) : null}
                      {tracker.canUseFreeze ? (
                        <View style={styles.flex}>
                          <Button
                            testID="habit-freeze-streak"
                            label={m.habitsUseFreezeAction}
                            variant="secondary"
                            disabled={actionLock.isLocked}
                            onPress={() =>
                              runScopedAction('screen', () =>
                                onStreakAction({
                                  actionType: 'freeze',
                                  periodStart: recoveryPeriodStart,
                                })
                              )
                            }
                            fullWidth
                          />
                        </View>
                      ) : null}
                    </View>
                  </Section>
                ) : null}
              </View>
            ) : null}

            {effectiveTab === 'entries' ? (
              tracker.entries.length === 0 ? (
                <EmptyState
                  icon="list-outline"
                  title={m.habitsNoEntries}
                  actionLabel={
                    canManage && onLogEntry ? m.habitsLogEntryAction : undefined
                  }
                  onAction={canManage && onLogEntry ? onLogEntry : undefined}
                />
              ) : (
                <View style={{ gap: theme.space['2'] }}>
                  {tracker.entries.map((entry) => (
                    <Card key={entry.id} testID={`habit-entry-${entry.id}`}>
                      <View style={{ gap: theme.space['1.5'] }}>
                        <View
                          style={[styles.rowBetween, { gap: theme.space['2'] }]}
                        >
                          <Text variant="ui-sm">{entry.valueLabel}</Text>
                          <View style={[styles.row, { gap: theme.space['1'] }]}>
                            {entry.syncPending ? (
                              <Badge
                                label={m.offlineEditQueued}
                                tone="orange"
                              />
                            ) : null}
                            <Text variant="small" tone="muted">
                              {entry.dateLabel}
                            </Text>
                          </View>
                        </View>
                        {entry.memberName ? (
                          <Text variant="small" tone="muted">
                            {entry.memberName}
                          </Text>
                        ) : null}
                        {entry.note ? (
                          <Text variant="body" tone="muted">
                            {entry.note}
                          </Text>
                        ) : null}
                        {entry.tags && entry.tags.length > 0 ? (
                          <View
                            style={[styles.tagWrap, { gap: theme.space['1'] }]}
                          >
                            {entry.tags.map((tag, index) => (
                              <Badge
                                key={`${entry.id}-tag-${index}-${tag}`}
                                testID={`habit-entry-tag-${entry.id}-${index}`}
                                label={tag}
                                tone="neutral"
                                calm
                              />
                            ))}
                          </View>
                        ) : null}
                        {canManage &&
                        !entry.readOnly &&
                        (onEditEntry || onDeleteEntry) ? (
                          <View
                            style={[
                              styles.row,
                              styles.actions,
                              { gap: theme.space['2'] },
                            ]}
                          >
                            {onEditEntry ? (
                              <Button
                                testID={`habit-entry-edit-${entry.id}`}
                                label={m.commonEdit}
                                size="sm"
                                variant="outline"
                                disabled={actionLock.isLocked}
                                onPress={() => onEditEntry(entry.id)}
                              />
                            ) : null}
                            {onDeleteEntry ? (
                              <Button
                                testID={`habit-entry-delete-${entry.id}`}
                                label={m.habitsDeleteEntryAction}
                                size="sm"
                                variant="destructive"
                                disabled={actionLock.isLocked}
                                onPress={() => {
                                  setDialogError(null);
                                  setDeletingEntry(entry);
                                }}
                              />
                            ) : null}
                          </View>
                        ) : null}
                      </View>
                    </Card>
                  ))}
                  {entriesNotice ? (
                    <Text variant="small" tone="muted">
                      {entriesNotice}
                    </Text>
                  ) : null}
                </View>
              )
            ) : null}

            {effectiveTab === 'leaderboard' ? (
              tracker.leaderboard.length === 0 ? (
                <EmptyState
                  icon="trophy-outline"
                  title={m.habitsNoLeaderboard}
                />
              ) : (
                <View style={{ gap: theme.space['2'] }}>
                  {tracker.leaderboard.map((row) => (
                    <Card key={row.id} testID={`habit-leaderboard-${row.id}`}>
                      <View
                        style={[styles.rowBetween, { gap: theme.space['2'] }]}
                      >
                        <Text variant="ui-sm">{`#${row.rank} ${row.memberName}`}</Text>
                        <View style={[styles.row, { gap: theme.space['2'] }]}>
                          {row.streakLabel ? (
                            <Badge label={row.streakLabel} tone="orange" />
                          ) : null}
                          {row.valueLabel ? (
                            <Text variant="numeric">{row.valueLabel}</Text>
                          ) : null}
                        </View>
                      </View>
                    </Card>
                  ))}
                </View>
              )
            ) : null}
          </ScrollView>
        ) : null}
      </ScreenStateGate>

      <Dialog
        visible={confirmArchiveOpen && !isNoPermission && canManage}
        title={m.habitsArchiveTrackerTitle}
        description={
          tracker
            ? `${tracker.name} — ${m.habitsArchiveTrackerMessage}`
            : m.habitsArchiveTrackerMessage
        }
        confirmLabel={m.habitsArchiveTrackerAction}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={actionLock.isLocked}
        onConfirm={() => {
          if (!tracker || !onArchiveTracker || !canManage) return;
          const trackerId = tracker.id;
          runScopedAction('dialog', async (runToken) => {
            await onArchiveTracker(trackerId);
            if (scopeTokenRef.current !== runToken) return;
            setConfirmArchiveOpen(false);
            setDialogError(null);
          });
        }}
        onCancel={() => {
          if (!actionLock.isLocked) {
            setConfirmArchiveOpen(false);
            setDialogError(null);
          }
        }}
        testID="habit-detail-archive-dialog"
      >
        {dialogError ? <Banner title={dialogError} tone="error" /> : null}
      </Dialog>

      <Dialog
        visible={deletingEntry !== null && !isNoPermission && canManage}
        title={m.habitsDeleteEntryTitle}
        description={
          deletingEntry
            ? `${deletingEntry.valueLabel} (${deletingEntry.dateLabel}) — ${m.habitsDeleteEntryMessage}`
            : m.habitsDeleteEntryMessage
        }
        confirmLabel={m.habitsDeleteEntryAction}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={actionLock.isLocked}
        onConfirm={() => {
          if (!deletingEntry || !onDeleteEntry || !canManage) return;
          const entryId = deletingEntry.id;
          runScopedAction('dialog', async (runToken) => {
            await onDeleteEntry(entryId);
            if (scopeTokenRef.current !== runToken) return;
            setDeletingEntry(null);
            setDialogError(null);
          });
        }}
        onCancel={() => {
          if (!actionLock.isLocked) {
            setDeletingEntry(null);
            setDialogError(null);
          }
        }}
        testID="habit-entry-delete-dialog"
      >
        {dialogError ? <Banner title={dialogError} tone="error" /> : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  actions: { justifyContent: 'flex-end' },
});
