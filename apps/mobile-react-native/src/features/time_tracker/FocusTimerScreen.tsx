import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { extractSafeErrorMessage } from './errorMessage';
import type { FocusTimerSnapshot } from './types';

export interface FocusTimerScreenProps {
  /** Account and workspace scope key; changing it closes dialogs, clears errors, and ignores late results. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  snapshot: FocusTimerSnapshot | null;
  canManage?: boolean;
  onStartFocus?: () => void | Promise<void>;
  onPause?: () => void | Promise<void>;
  onResume?: () => void | Promise<void>;
  onSkip?: () => void | Promise<void>;
  onStop?: () => void | Promise<void>;
  onOpenSettings?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function FocusTimerScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  snapshot,
  canManage = true,
  onStartFocus,
  onPause,
  onResume,
  onSkip,
  onStop,
  onOpenSettings,
  onBack,
  onRetry,
  errorDescription,
}: FocusTimerScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);

  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const prevScopeRef = useRef(scopeKey);
  const activeScopeRef = useRef<string | null>(null);
  const conflictOpenRef = useRef(conflictDialogOpen);
  conflictOpenRef.current = conflictDialogOpen;

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    activeScopeRef.current = null;
    setConflictDialogOpen(false);
    setActionError(null);
    setConflictError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (!canManage || status === 'no-permission') {
      setConflictDialogOpen(false);
      setConflictError(null);
    }
  }, [canManage, status]);

  const actionLock = useSubmitLock({
    onError: (error) => {
      if (activeScopeRef.current !== scopeKeyRef.current) return;
      const message = extractSafeErrorMessage(
        error,
        m.commonSomethingWentWrong
      );
      if (conflictOpenRef.current) {
        setConflictError(message);
      } else {
        setActionError(message);
      }
    },
  });

  const runScopedAction = (action: () => void | Promise<void>) => {
    const submittedScope = scopeKey;
    activeScopeRef.current = submittedScope;
    setActionError(null);
    actionLock.run(async () => {
      await action();
    });
  };

  const handleStartPress = () => {
    if (!canManage || !onStartFocus || !snapshot) return;
    if (snapshot.hasConflictRunning || snapshot.hasConflictPaused) {
      setConflictError(null);
      setConflictDialogOpen(true);
      return;
    }
    runScopedAction(onStartFocus);
  };

  const handleConfirmReplace = () => {
    if (!canManage || !onStartFocus) return;
    const submittedScope = scopeKey;
    activeScopeRef.current = submittedScope;
    setConflictError(null);
    setActionError(null);
    actionLock.run(async () => {
      await onStartFocus();
      if (scopeKeyRef.current !== submittedScope) return;
      setConflictDialogOpen(false);
    });
  };

  const phaseLabel =
    snapshot?.phase === 'shortBreak'
      ? m.timerShortBreak
      : snapshot?.phase === 'longBreak'
        ? m.timerLongBreak
        : m.timerFocusTime;

  const isRunningConflict = Boolean(snapshot?.hasConflictRunning);

  return (
    <Screen
      title={m.timerPomodoro}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onOpenSettings && status !== 'no-permission' ? (
          <IconButton
            testID="focus-timer-settings"
            icon="settings-outline"
            variant="surface"
            accessibilityLabel={m.timerPomodoroSettings}
            onPress={onOpenSettings}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={snapshot !== null}
        errorBanner={errorBanner}
        emptyIcon="timer-outline"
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
        {snapshot ? (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['4'],
            }}
          >
            {actionError ? (
              <Banner
                testID="focus-timer-action-error"
                title={actionError}
                tone="error"
              />
            ) : null}

            <Card testID="focus-timer-card">
              <View style={[styles.centerBlock, { gap: theme.space['3'] }]}>
                <Badge
                  label={
                    snapshot.phase === 'idle'
                      ? m.timerPomodoro
                      : snapshot.isPaused
                        ? `${phaseLabel} · ${m.timerPaused}`
                        : phaseLabel
                  }
                  tone={
                    snapshot.phase === 'focus'
                      ? 'primary'
                      : snapshot.phase === 'idle'
                        ? 'neutral'
                        : 'teal'
                  }
                />

                <Text
                  testID="focus-timer-countdown"
                  variant="display-xl"
                  align="center"
                  style={styles.tabular}
                  accessibilityLabel={`${phaseLabel}, ${snapshot.remainingLabel}`}
                >
                  {snapshot.remainingLabel}
                </Text>

                <Text variant="small" tone="muted" align="center">
                  {snapshot.phase === 'idle'
                    ? formatMessage(
                        m.timerPomodoroSummary,
                        {
                          focus: snapshot.focusMinutes,
                          rest: snapshot.shortBreakMinutes,
                        },
                        locale
                      )
                    : formatMessage(
                        m.timerPomodoroCycle,
                        {
                          current: snapshot.cycleCurrent,
                          total: snapshot.cycleTotal,
                        },
                        locale
                      )}
                </Text>

                {snapshot.sessionTitle ? (
                  <Text variant="ui" align="center">
                    {snapshot.sessionTitle}
                  </Text>
                ) : null}

                {snapshot.linkedTaskName ? (
                  <Badge
                    label={`${m.timerLinkTask}: ${snapshot.linkedTaskName}`}
                    tone="blue"
                  />
                ) : null}

                {snapshot.breakTimeLabel ? (
                  <Text
                    testID="focus-timer-break-time"
                    variant="small"
                    tone="muted"
                  >
                    {`${m.timerBreakDuration}: ${snapshot.breakTimeLabel}`}
                  </Text>
                ) : null}
              </View>
            </Card>

            {canManage ? (
              snapshot.phase === 'idle' ? (
                onStartFocus ? (
                  <Button
                    testID="focus-timer-start"
                    label={m.timerPomodoroStart}
                    variant="primary"
                    loading={actionLock.isLocked}
                    disabled={actionLock.isLocked}
                    onPress={handleStartPress}
                    fullWidth
                  />
                ) : null
              ) : (
                <View style={{ gap: theme.space['2'] }}>
                  <View style={[styles.row, { gap: theme.space['2'] }]}>
                    {snapshot.isPaused
                      ? onResume && (
                          <View style={styles.flex}>
                            <Button
                              testID="focus-timer-resume"
                              label={m.timerResume}
                              variant="primary"
                              loading={actionLock.isLocked}
                              disabled={actionLock.isLocked}
                              onPress={() => runScopedAction(onResume)}
                              fullWidth
                            />
                          </View>
                        )
                      : onPause && (
                          <View style={styles.flex}>
                            <Button
                              testID="focus-timer-pause"
                              label={m.timerPause}
                              variant="secondary"
                              loading={actionLock.isLocked}
                              disabled={actionLock.isLocked}
                              onPress={() => runScopedAction(onPause)}
                              fullWidth
                            />
                          </View>
                        )}
                    {onSkip ? (
                      <View style={styles.flex}>
                        <Button
                          testID="focus-timer-skip"
                          label={m.timerPomodoroSkip}
                          variant="outline"
                          disabled={actionLock.isLocked}
                          onPress={() => runScopedAction(onSkip)}
                          fullWidth
                        />
                      </View>
                    ) : null}
                  </View>
                  {onStop ? (
                    <Button
                      testID="focus-timer-stop"
                      label={m.timerStop}
                      variant="destructive"
                      disabled={actionLock.isLocked}
                      onPress={() => runScopedAction(onStop)}
                      fullWidth
                    />
                  ) : null}
                </View>
              )
            ) : null}
          </ScrollView>
        ) : null}
      </ScreenStateGate>

      <Dialog
        visible={conflictDialogOpen}
        title={
          isRunningConflict
            ? m.taskBoardDetailFocusReplaceTitle
            : m.taskBoardDetailFocusReplacePausedTitle
        }
        description={
          isRunningConflict
            ? m.taskBoardDetailFocusReplaceMessage
            : m.taskBoardDetailFocusReplacePausedMessage
        }
        confirmLabel={m.taskBoardDetailFocusReplaceConfirm}
        cancelLabel={m.commonCancel}
        confirmLoading={actionLock.isLocked}
        onConfirm={handleConfirmReplace}
        onCancel={() => {
          if (!actionLock.isLocked) {
            setConflictError(null);
            setConflictDialogOpen(false);
          }
        }}
        testID="focus-timer-conflict-dialog"
      >
        {conflictError ? (
          <Banner
            testID="focus-timer-conflict-error"
            title={conflictError}
            tone="error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centerBlock: { alignItems: 'center', paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center' },
  tabular: { fontVariant: ['tabular-nums'] },
});
