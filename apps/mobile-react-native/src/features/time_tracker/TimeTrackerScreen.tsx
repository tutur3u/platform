import React, { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  Select,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { formatClockElapsed, formatTimerDuration } from './timeCalculations';

export interface TimeSessionItem {
  id: string;
  title: string;
  categoryName?: string;
  timeRangeLabel: string;
  /** Break-aware net duration in milliseconds computed by time-tracker logic. */
  durationMs: number;
}

export interface RunningTimerState {
  id: string;
  title: string;
  categoryName?: string;
  /** Break-aware elapsed milliseconds computed by time-tracker logic. */
  elapsedMs: number;
  paused: boolean;
}

export interface TimeTrackerScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Break-aware, timezone-aware daily total in milliseconds computed by time-tracker logic. */
  todayTotalMs: number;
  /** Break-aware, timezone-aware weekly total in milliseconds computed by time-tracker logic. */
  weekTotalMs: number;
  runningTimer: RunningTimerState | null;
  sessions: readonly TimeSessionItem[];
  categories: readonly SelectOption[];
  onStartTimer: (payload: {
    title: string;
    categoryId: string | null;
  }) => void | Promise<void>;
  onPauseTimer?: () => void | Promise<void>;
  onResumeTimer?: () => void | Promise<void>;
  onStopTimer?: () => void | Promise<void>;
  onOpenManualEntry?: () => void;
  onSelectSession?: (session: TimeSessionItem) => void;
  onDeleteSession?: (session: TimeSessionItem) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function TimeTrackerScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  todayTotalMs,
  weekTotalMs,
  runningTimer,
  sessions,
  categories,
  onStartTimer,
  onPauseTimer,
  onResumeTimer,
  onStopTimer,
  onOpenManualEntry,
  onSelectSession,
  onDeleteSession,
  onActionError,
  onRetry,
  onBack,
}: TimeTrackerScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [draftTitle, setDraftTitle] = useState('');
  const [draftCategoryId, setDraftCategoryId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TimeSessionItem | null>(
    null
  );

  const timerLock = useSubmitLock({ onError: onActionError });
  const deleteLock = useSubmitLock({ onError: onActionError });

  const todayText = formatTimerDuration(todayTotalMs, m.timerInvalidDuration);
  const weekText = formatTimerDuration(weekTotalMs, m.timerInvalidDuration);

  return (
    <Screen
      title={m.timerTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onOpenManualEntry ? (
          <IconButton
            icon="add"
            accessibilityLabel={m.timerAddMissedEntry}
            onPress={onOpenManualEntry}
            testID="timer-add-manual"
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={sessions.length > 0 || runningTimer !== null}
        errorBanner={errorBanner}
        emptyIcon="timer-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.timerNoSessions,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          data={sessions}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
          ListHeaderComponent={
            <View style={{ gap: theme.space['3'] }}>
              <Card>
                <View style={{ gap: theme.space['3'] }}>
                  <View style={styles.timerTop}>
                    <Text
                      variant="display-lg"
                      style={styles.mono}
                      testID="timer-elapsed"
                    >
                      {formatClockElapsed(runningTimer?.elapsedMs ?? 0)}
                    </Text>
                    {runningTimer ? (
                      <Badge
                        label={
                          runningTimer.paused ? m.timerPaused : m.timerRunning
                        }
                        tone={runningTimer.paused ? 'orange' : 'green'}
                      />
                    ) : null}
                  </View>

                  {runningTimer ? (
                    <View style={{ gap: theme.space['2'] }}>
                      <Text variant="ui">{runningTimer.title}</Text>
                      {runningTimer.categoryName ? (
                        <Badge label={runningTimer.categoryName} tone="blue" />
                      ) : null}
                      <View style={[styles.row, { gap: theme.space['2'] }]}>
                        {runningTimer.paused && onResumeTimer ? (
                          <Button
                            label={m.timerResume}
                            disabled={timerLock.isLocked}
                            loading={timerLock.isLocked}
                            onPress={() => timerLock.run(() => onResumeTimer())}
                            style={styles.flex}
                            testID="timer-resume"
                          />
                        ) : null}
                        {!runningTimer.paused && onPauseTimer ? (
                          <Button
                            label={m.timerPause}
                            variant="outline"
                            disabled={timerLock.isLocked}
                            loading={timerLock.isLocked}
                            onPress={() => timerLock.run(() => onPauseTimer())}
                            style={styles.flex}
                            testID="timer-pause"
                          />
                        ) : null}
                        {onStopTimer ? (
                          <Button
                            label={m.timerStop}
                            variant="destructive"
                            disabled={timerLock.isLocked}
                            loading={timerLock.isLocked}
                            onPress={() => timerLock.run(() => onStopTimer())}
                            style={styles.flex}
                            testID="timer-stop"
                          />
                        ) : null}
                      </View>
                    </View>
                  ) : (
                    <View style={{ gap: theme.space['3'] }}>
                      <TextField
                        label={m.timerSessionTitle}
                        value={draftTitle}
                        onChangeText={setDraftTitle}
                        placeholder={m.inputPlaceholderTimeTitle}
                        editable={!timerLock.isLocked}
                        testID="timer-title-input"
                      />
                      <Select
                        label={m.timerCategory}
                        value={draftCategoryId}
                        options={categories}
                        placeholder={m.timerSelectCategoryPlaceholder}
                        closeLabel={m.commonClose}
                        disabled={timerLock.isLocked}
                        onChange={setDraftCategoryId}
                        testID="timer-category-select"
                      />
                      <Button
                        label={m.timerStart}
                        disabled={timerLock.isLocked}
                        loading={timerLock.isLocked}
                        onPress={() =>
                          timerLock.run(() =>
                            onStartTimer({
                              title: draftTitle.trim() || m.timerWorkSession,
                              categoryId: draftCategoryId,
                            })
                          )
                        }
                        fullWidth
                        testID="timer-start"
                      />
                    </View>
                  )}
                </View>
              </Card>

              <View style={[styles.row, { gap: theme.space['2'] }]}>
                <Card style={styles.flex}>
                  <Text variant="label" tone="muted">
                    {m.timerToday}
                  </Text>
                  <Text variant="heading" testID="timer-today-total">
                    {todayText}
                  </Text>
                </Card>
                <Card style={styles.flex}>
                  <Text variant="label" tone="muted">
                    {m.timerThisWeek}
                  </Text>
                  <Text variant="heading" testID="timer-week-total">
                    {weekText}
                  </Text>
                </Card>
              </View>

              <Text variant="label" tone="muted" accessibilityRole="header">
                {m.timerRecentSessions}
              </Text>
            </View>
          }
          ListEmptyComponent={
            <Card>
              <Text variant="body" tone="muted">
                {m.timerNoSessions}
              </Text>
            </Card>
          }
          renderItem={({ item }) => (
            <Card testID={`timer-session-${item.id}`}>
              <View style={styles.sessionRow}>
                <View style={[styles.flex, { gap: theme.space['1'] }]}>
                  <Text variant="ui" numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text variant="small" tone="muted">
                    {item.timeRangeLabel}
                  </Text>
                  {item.categoryName ? (
                    <View style={styles.categoryWrap}>
                      <Badge
                        testID={`timer-session-category-${item.id}`}
                        label={item.categoryName}
                        tone="blue"
                        calm
                      />
                    </View>
                  ) : null}
                </View>
                <Text
                  variant="ui-sm"
                  testID={`timer-session-duration-${item.id}`}
                >
                  {formatTimerDuration(item.durationMs, m.timerInvalidDuration)}
                </Text>
                {onSelectSession ? (
                  <IconButton
                    testID={`timer-session-edit-${item.id}`}
                    icon="create-outline"
                    accessibilityLabel={m.commonEdit}
                    onPress={() => onSelectSession(item)}
                  />
                ) : null}
                {onDeleteSession ? (
                  <IconButton
                    testID={`timer-session-delete-${item.id}`}
                    icon="trash-outline"
                    accessibilityLabel={m.timerDeleteSession}
                    disabled={deleteLock.isLocked}
                    onPress={() => setPendingDelete(item)}
                  />
                ) : null}
              </View>
            </Card>
          )}
        />
      </ScreenStateGate>

      <Dialog
        testID="timer-delete-dialog"
        visible={pendingDelete !== null}
        title={m.timerDeleteSession}
        description={m.timerDeleteConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          if (!target || !onDeleteSession) return;
          deleteLock.run(async () => {
            await onDeleteSession(target);
            setPendingDelete(null);
          });
        }}
      />
    </Screen>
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
  timerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mono: {
    fontVariant: ['tabular-nums'],
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  categoryWrap: {
    flexDirection: 'row',
  },
});
