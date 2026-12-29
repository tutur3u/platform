import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  isPomodoroSettingsValid,
  POMODORO_LIMITS,
} from '../../logic/time-tracker/validation';
import {
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  ScreenStateGate,
  Sheet,
  Switch,
  Text,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { extractSafeErrorMessage } from './partsHelpers';
import type { PomodoroSettingsRecord } from './partsTypes';

export interface PomodoroSettingsSheetProps {
  /** Account and workspace scope key; changing it resets drafts, closes dialogs, and ignores late results. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  settings: PomodoroSettingsRecord;
  canManage?: boolean;
  onSave: (settings: PomodoroSettingsRecord) => void | Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
}

interface PomodoroDraft {
  readonly focusMinutes: number;
  readonly shortBreakMinutes: number;
  readonly longBreakMinutes: number;
  readonly sessionsUntilLongBreak: number;
  readonly autoStartBreaks: boolean;
  readonly autoStartFocus: boolean;
}

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  if (!Number.isFinite(rounded)) return min;
  return Math.max(min, Math.min(max, rounded));
}

interface StepperSettingRowProps {
  testID: string;
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  disabled: boolean;
  locale: Locale;
  onChange: (next: number) => void;
}

function StepperSettingRow({
  testID,
  label,
  value,
  min,
  max,
  unit,
  disabled,
  locale,
  onChange,
}: StepperSettingRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const ratio = max > min ? (value - min) / (max - min) : 0;
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  const valueLabel = unit ? `${value} ${unit}` : String(value);

  return (
    <View style={{ gap: theme.space['2'] }} testID={testID}>
      <View style={styles.stepperHeader}>
        <Text variant="ui-sm" style={styles.flex}>
          {label}
        </Text>
        <Text testID={`${testID}-value`} variant="ui-sm" style={styles.tabular}>
          {valueLabel}
        </Text>
      </View>

      <View style={[styles.stepperControls, { gap: theme.space['2'] }]}>
        <IconButton
          testID={`${testID}-dec`}
          icon="remove"
          variant="surface"
          accessibilityLabel={formatMessage(
            m.timerPomodoroDecrease,
            { label },
            locale
          )}
          disabled={disabled || value <= min}
          onPress={() => onChange(clampInt(value - 1, min, max))}
        />

        <View
          testID={`${testID}-track`}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ min, max, now: value, text: valueLabel }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => {
            if (disabled) return;
            if (event.nativeEvent.actionName === 'increment') {
              onChange(clampInt(value + 1, min, max));
            } else if (event.nativeEvent.actionName === 'decrement') {
              onChange(clampInt(value - 1, min, max));
            }
          }}
          style={[
            styles.track,
            {
              backgroundColor: theme.colors.surfaceSunken,
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <View
            style={[
              styles.fill,
              {
                width: `${percent}%`,
                backgroundColor: theme.colors.primary,
                borderRadius: theme.radius.full,
              },
            ]}
          />
        </View>

        <IconButton
          testID={`${testID}-inc`}
          icon="add"
          variant="surface"
          accessibilityLabel={formatMessage(
            m.timerPomodoroIncrease,
            { label },
            locale
          )}
          disabled={disabled || value >= max}
          onPress={() => onChange(clampInt(value + 1, min, max))}
        />
      </View>
    </View>
  );
}

/**
 * Pomodoro configuration sheet matching Flutter's `PomodoroSettingsDialog`
 * (`pomodoro_settings_dialog.dart`), bounded strictly by `POMODORO_LIMITS`.
 * Closing never stops or alters any running timer.
 */
export function PomodoroSettingsSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  settings,
  canManage = true,
  onSave,
  onClose,
  onRetry,
}: PomodoroSettingsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const effectiveStatus: ScreenStatus = !canManage ? 'no-permission' : status;

  const sourceDraft = useMemo<PomodoroDraft>(
    () => ({
      focusMinutes: clampInt(
        settings.focusMinutes,
        POMODORO_LIMITS.focusMinutes.min,
        POMODORO_LIMITS.focusMinutes.max
      ),
      shortBreakMinutes: clampInt(
        settings.shortBreakMinutes,
        POMODORO_LIMITS.shortBreakMinutes.min,
        POMODORO_LIMITS.shortBreakMinutes.max
      ),
      longBreakMinutes: clampInt(
        settings.longBreakMinutes,
        POMODORO_LIMITS.longBreakMinutes.min,
        POMODORO_LIMITS.longBreakMinutes.max
      ),
      sessionsUntilLongBreak: clampInt(
        settings.sessionsUntilLongBreak,
        POMODORO_LIMITS.sessionsUntilLongBreak.min,
        POMODORO_LIMITS.sessionsUntilLongBreak.max
      ),
      autoStartBreaks: Boolean(settings.autoStartBreaks),
      autoStartFocus: Boolean(settings.autoStartFocus),
    }),
    [
      settings.focusMinutes,
      settings.shortBreakMinutes,
      settings.longBreakMinutes,
      settings.sessionsUntilLongBreak,
      settings.autoStartBreaks,
      settings.autoStartFocus,
    ]
  );

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: visible && effectiveStatus === 'ready',
    identity: visible
      ? `${scopeKey}::pomodoro-settings`
      : `${scopeKey}::pomodoro-closed`,
  });

  const [saveError, setSaveError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const activeSaveScopeRef = useRef<string | null>(null);
  const latestDraftRef = useRef(draft.values);
  latestDraftRef.current = draft.values;
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    activeSaveScopeRef.current = null;
    setSaveError(null);
    setDiscardOpen(false);
  }, [scopeKey, visible]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onCloseRef.current();
    }
    // Clear state and close open sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (activeSaveScopeRef.current !== scopeRef.current) return;
      setSaveError(extractSafeErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const handleRequestClose = () => {
    if (saveLock.isLocked) return;
    if (effectiveStatus !== 'no-permission' && draft.isDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = () => {
    if (!canManage || effectiveStatus !== 'ready' || saveLock.isLocked) return;
    const current = latestDraftRef.current;
    if (!isPomodoroSettingsValid(current)) {
      setSaveError(m.commonSomethingWentWrong);
      return;
    }

    const submittedScope = scopeRef.current;
    activeSaveScopeRef.current = submittedScope;
    setSaveError(null);

    const payload: PomodoroSettingsRecord = {
      ...current,
      ...(settings.preservedFields !== undefined
        ? { preservedFields: settings.preservedFields }
        : {}),
    };

    saveLock.run(async () => {
      await onSave(payload);
      if (scopeRef.current !== submittedScope) return;
      draft.reset(current);
      onClose();
    });
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={m.timerPomodoroSettings}
        closeLabel={m.commonClose}
        testID="pomodoro-settings-sheet"
        footer={
          effectiveStatus === 'ready' ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <View style={styles.flex}>
                <Button
                  testID="pomodoro-settings-cancel"
                  label={m.commonCancel}
                  variant="outline"
                  disabled={saveLock.isLocked}
                  onPress={handleRequestClose}
                  fullWidth
                />
              </View>
              <View style={styles.flex}>
                <Button
                  testID="pomodoro-settings-save"
                  label={m.timerSave}
                  variant="primary"
                  loading={saveLock.isLocked}
                  disabled={saveLock.isLocked}
                  onPress={handleSave}
                  fullWidth
                />
              </View>
            </View>
          ) : undefined
        }
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={effectiveStatus === 'ready'}
          errorBanner={errorBanner}
          emptyIcon="timer-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.timerPomodoroSettings,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription: errorDescription ?? m.homeSectionLoadFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          <View style={{ gap: theme.space['4'] }}>
            <Text variant="body-sm" tone="muted">
              {m.timerPomodoroSettingsDescription}
            </Text>

            {saveError ? (
              <Banner
                testID="pomodoro-settings-error"
                tone="error"
                title={saveError}
              />
            ) : null}

            <StepperSettingRow
              testID="pomodoro-focus-minutes"
              label={m.timerFocusTime}
              value={draft.values.focusMinutes}
              min={POMODORO_LIMITS.focusMinutes.min}
              max={POMODORO_LIMITS.focusMinutes.max}
              unit={m.settingsMinutesUnit}
              disabled={saveLock.isLocked}
              locale={locale}
              onChange={(next) => {
                setSaveError(null);
                draft.updateField('focusMinutes', next);
              }}
            />

            <StepperSettingRow
              testID="pomodoro-short-break"
              label={m.timerShortBreak}
              value={draft.values.shortBreakMinutes}
              min={POMODORO_LIMITS.shortBreakMinutes.min}
              max={POMODORO_LIMITS.shortBreakMinutes.max}
              unit={m.settingsMinutesUnit}
              disabled={saveLock.isLocked}
              locale={locale}
              onChange={(next) => {
                setSaveError(null);
                draft.updateField('shortBreakMinutes', next);
              }}
            />

            <StepperSettingRow
              testID="pomodoro-long-break"
              label={m.timerLongBreak}
              value={draft.values.longBreakMinutes}
              min={POMODORO_LIMITS.longBreakMinutes.min}
              max={POMODORO_LIMITS.longBreakMinutes.max}
              unit={m.settingsMinutesUnit}
              disabled={saveLock.isLocked}
              locale={locale}
              onChange={(next) => {
                setSaveError(null);
                draft.updateField('longBreakMinutes', next);
              }}
            />

            <StepperSettingRow
              testID="pomodoro-sessions-until-long"
              label={m.timerSessionsUntilLong}
              value={draft.values.sessionsUntilLongBreak}
              min={POMODORO_LIMITS.sessionsUntilLongBreak.min}
              max={POMODORO_LIMITS.sessionsUntilLongBreak.max}
              disabled={saveLock.isLocked}
              locale={locale}
              onChange={(next) => {
                setSaveError(null);
                draft.updateField('sessionsUntilLongBreak', next);
              }}
            />

            <Card>
              <Switch
                testID="pomodoro-auto-start-breaks"
                label={m.timerAutoStartBreaks}
                value={draft.values.autoStartBreaks}
                disabled={saveLock.isLocked}
                onValueChange={(next) => {
                  setSaveError(null);
                  draft.updateField('autoStartBreaks', next);
                }}
              />
            </Card>

            <Card>
              <Switch
                testID="pomodoro-auto-start-focus"
                label={m.timerAutoStartFocus}
                value={draft.values.autoStartFocus}
                disabled={saveLock.isLocked}
                onValueChange={(next) => {
                  setSaveError(null);
                  draft.updateField('autoStartFocus', next);
                }}
              />
            </Card>
          </View>
        </ScreenStateGate>
      </Sheet>

      <Dialog
        testID="pomodoro-settings-discard-dialog"
        visible={discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  stepperHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  track: {
    flex: 1,
    height: 8,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
