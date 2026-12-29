import React, { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  Screen,
  ScreenStateGate,
  Section,
  Switch,
  Text,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  REMINDER_OFFSET_ORDER,
  type ReminderOffsetKey,
  type ReminderSettingsDraft,
  type ReminderStatusInfo,
} from './types';

export interface ReminderSettingsScreenProps {
  status: ScreenStatus;
  /** Account/user scope key; changing it re-hydrates settings and clears drafts/errors. */
  scopeKey: string;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  settings: ReminderSettingsDraft | null;
  reminderStatus: ReminderStatusInfo | null;
  canManage?: boolean;
  onSave?: (draft: ReminderSettingsDraft) => void | Promise<void>;
  onEnableNotifications?: () => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface ActionErrorState {
  detail: string | null;
}

const DEFAULT_DRAFT: ReminderSettingsDraft = {
  tasksEnabled: true,
  eventsEnabled: true,
  taskOffsets: REMINDER_OFFSET_ORDER,
  eventOffsets: REMINDER_OFFSET_ORDER,
};

const DRAFT_FIELDS: readonly (keyof ReminderSettingsDraft)[] = [
  'tasksEnabled',
  'eventsEnabled',
  'taskOffsets',
  'eventOffsets',
];

function extractErrorDetail(error: unknown): string | null {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return null;
}

function offsetsEqual(
  a: readonly ReminderOffsetKey[],
  b: readonly ReminderOffsetKey[]
): boolean {
  return a.length === b.length && a.every((item, idx) => item === b[idx]);
}

function draftEquals(
  a: ReminderSettingsDraft,
  b: ReminderSettingsDraft
): boolean {
  return (
    a.tasksEnabled === b.tasksEnabled &&
    a.eventsEnabled === b.eventsEnabled &&
    offsetsEqual(a.taskOffsets, b.taskOffsets) &&
    offsetsEqual(a.eventOffsets, b.eventOffsets)
  );
}

function toggleOffset(
  list: readonly ReminderOffsetKey[],
  key: ReminderOffsetKey
): readonly ReminderOffsetKey[] {
  const exists = list.includes(key);
  const next = exists ? list.filter((item) => item !== key) : [...list, key];
  return REMINDER_OFFSET_ORDER.filter((item) => next.includes(item));
}

export function ReminderSettingsScreen({
  status,
  scopeKey,
  offline = false,
  errorBanner,
  locale = 'en',
  settings,
  reminderStatus,
  canManage = true,
  onSave,
  onEnableNotifications,
  onRefresh,
  onBack,
  onRetry,
  errorDescription,
}: ReminderSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isNoPermission = status === 'no-permission';
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const lastSaveScopeRef = useRef(scopeKey);
  const lastRefreshScopeRef = useRef(scopeKey);
  const lastPermissionScopeRef = useRef(scopeKey);

  const draftState = useHydratedDraft({
    source: settings ?? DEFAULT_DRAFT,
    ready: settings !== null,
    identity: `reminder-settings:${scopeKey}`,
    isEqual: draftEquals,
  });
  const { reset: resetDraft, setValues: setDraftValues } = draftState;

  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [saveError, setSaveError] = useState<ActionErrorState | null>(null);
  const [refreshError, setRefreshError] = useState<ActionErrorState | null>(
    null
  );
  const [permissionError, setPermissionError] =
    useState<ActionErrorState | null>(null);

  const draftLatestRef = useRef(draftState.values);
  draftLatestRef.current = draftState.values;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const touchedFieldsRef = useRef<Set<keyof ReminderSettingsDraft>>(new Set());
  const prevSettingsRef = useRef<{
    scopeKey: string;
    settings: ReminderSettingsDraft | null;
  }>({
    scopeKey,
    settings,
  });

  useEffect(() => {
    touchedFieldsRef.current.clear();
    setConfirmDiscardOpen(false);
    setSaveError(null);
    setRefreshError(null);
    setPermissionError(null);
    if (settingsRef.current === null) {
      resetDraft(DEFAULT_DRAFT);
    }
  }, [resetDraft, scopeKey]);

  useEffect(() => {
    const prev = prevSettingsRef.current;
    prevSettingsRef.current = { scopeKey, settings };
    if (settings === null) return;
    if (prev.scopeKey !== scopeKey) return;
    if (prev.settings !== null && draftEquals(prev.settings, settings)) return;

    if (!draftState.isDirty) {
      touchedFieldsRef.current.clear();
      if (!draftEquals(draftState.baseline, settings)) {
        resetDraft(settings);
      }
      return;
    }

    setDraftValues((current) => {
      let changed = false;
      const next = { ...current };
      for (const field of DRAFT_FIELDS) {
        if (touchedFieldsRef.current.has(field)) continue;
        if (field === 'taskOffsets' || field === 'eventOffsets') {
          if (!offsetsEqual(current[field], settings[field])) {
            next[field] = settings[field];
            changed = true;
          }
        } else if (current[field] !== settings[field]) {
          next[field] = settings[field];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [
    draftState.baseline,
    draftState.isDirty,
    resetDraft,
    scopeKey,
    setDraftValues,
    settings,
  ]);

  useEffect(() => {
    if (!onBack) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          return true;
        }
        if (draftState.isDirty) {
          setConfirmDiscardOpen(true);
          return true;
        }
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [confirmDiscardOpen, draftState.isDirty, onBack]);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (lastSaveScopeRef.current !== scopeKeyRef.current) return;
      setSaveError({ detail: extractErrorDetail(error) });
    },
  });
  const refreshLock = useSubmitLock({
    onError: (error) => {
      if (lastRefreshScopeRef.current !== scopeKeyRef.current) return;
      setRefreshError({ detail: extractErrorDetail(error) });
    },
  });
  const permissionLock = useSubmitLock({
    onError: (error) => {
      if (lastPermissionScopeRef.current !== scopeKeyRef.current) return;
      setPermissionError({ detail: extractErrorDetail(error) });
    },
  });

  const draft = draftState.values;
  const isDirty = draftState.isDirty;

  const updateDraftField = <K extends keyof ReminderSettingsDraft>(
    field: K,
    updater: (prev: ReminderSettingsDraft) => ReminderSettingsDraft[K]
  ) => {
    if (!canManage) return;
    touchedFieldsRef.current.add(field);
    setSaveError(null);
    setDraftValues((prev) => ({ ...prev, [field]: updater(prev) }));
  };

  const handleSave = () => {
    if (!canManage || !onSave || settings === null) return;
    const submitted = draftLatestRef.current;
    const runScope = scopeKeyRef.current;
    lastSaveScopeRef.current = runScope;
    setSaveError(null);
    saveLock.run(async () => {
      await onSave(submitted);
      if (scopeKeyRef.current !== runScope) return;
      if (draftEquals(draftLatestRef.current, submitted)) {
        touchedFieldsRef.current.clear();
        resetDraft(submitted);
      }
    });
  };

  const handleRefresh = () => {
    if (!onRefresh) return;
    const runScope = scopeKeyRef.current;
    lastRefreshScopeRef.current = runScope;
    setRefreshError(null);
    refreshLock.run(async () => {
      await onRefresh();
    });
  };

  const handleEnableNotifications = () => {
    if (!onEnableNotifications) return;
    const runScope = scopeKeyRef.current;
    lastPermissionScopeRef.current = runScope;
    setPermissionError(null);
    permissionLock.run(async () => {
      await onEnableNotifications();
    });
  };

  const handleBack = () => {
    if (!onBack) return;
    if (draftState.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const offsetLabels: Record<ReminderOffsetKey, string> = {
    '3d': m.reminders3d,
    '1d': m.reminders1d,
    '12h': m.reminders12h,
    '3h': m.reminders3h,
    '1h': m.reminders1h,
  };

  const renderTimingSection = (
    kind: 'task' | 'event',
    title: string,
    enabled: boolean,
    offsets: readonly ReminderOffsetKey[],
    onToggleEnabled: (value: boolean) => void,
    onToggleChip: (key: ReminderOffsetKey) => void
  ) => (
    <Card>
      <View style={{ gap: theme.space['3'] }}>
        <Switch
          testID={`reminders-${kind}-switch`}
          value={enabled}
          onValueChange={onToggleEnabled}
          disabled={!canManage}
          label={title}
        />
        {enabled ? (
          <View style={{ gap: theme.space['2'] }}>
            <Text variant="label" tone="muted">
              {m.remindersTiming}
            </Text>
            <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
              {REMINDER_OFFSET_ORDER.map((key) => {
                const selected = offsets.includes(key);
                return (
                  <Pressable
                    key={key}
                    testID={`reminders-${kind}-chip-${key}`}
                    disabled={!canManage}
                    accessibilityRole="checkbox"
                    accessibilityState={{
                      checked: selected,
                      disabled: !canManage,
                    }}
                    accessibilityLabel={`${title}, ${offsetLabels[key]}`}
                    onPress={() => onToggleChip(key)}
                    style={[
                      styles.chip,
                      {
                        minHeight: theme.mobile.touchTarget,
                        paddingHorizontal: theme.space['3'],
                        borderRadius: theme.radius.full,
                        borderColor: selected
                          ? theme.colors.primary
                          : theme.colors.borderStrong,
                        backgroundColor: selected
                          ? theme.colors.primary
                          : theme.colors.surface,
                        opacity: canManage ? 1 : 0.6,
                      },
                    ]}
                  >
                    <Text
                      variant="ui-sm"
                      tone={selected ? 'onPrimary' : 'default'}
                    >
                      {offsetLabels[key]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
    </Card>
  );

  return (
    <Screen
      title={m.remindersTitle}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={settings !== null || reminderStatus !== null}
        errorBanner={errorBanner}
        emptyIcon="notifications-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.remindersNeverChecked,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.remindersRefreshFailed,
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
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          {saveError ? (
            <Banner
              testID="reminders-save-error"
              title={m.commonSomethingWentWrong}
              description={saveError.detail ?? undefined}
              tone="error"
            />
          ) : null}

          {renderTimingSection(
            'task',
            m.remindersTaskTitle,
            draft.tasksEnabled,
            draft.taskOffsets,
            (value) => updateDraftField('tasksEnabled', () => value),
            (key) =>
              updateDraftField('taskOffsets', (prev) =>
                toggleOffset(prev.taskOffsets, key)
              )
          )}

          {renderTimingSection(
            'event',
            m.remindersEventTitle,
            draft.eventsEnabled,
            draft.eventOffsets,
            (value) => updateDraftField('eventsEnabled', () => value),
            (key) =>
              updateDraftField('eventOffsets', (prev) =>
                toggleOffset(prev.eventOffsets, key)
              )
          )}

          {isDirty && canManage && onSave ? (
            <Button
              testID="reminders-save"
              label={m.commonSave}
              variant="primary"
              loading={saveLock.isLocked}
              disabled={saveLock.isLocked}
              onPress={handleSave}
              fullWidth
            />
          ) : null}

          {reminderStatus ? (
            <Section title={m.remindersStatusTitle}>
              <Card testID="reminders-status-card">
                <View style={{ gap: theme.space['3'] }}>
                  {reminderStatus.notificationsEnabled !== null ? (
                    <View style={[styles.statusRow, { gap: theme.space['2'] }]}>
                      <Badge
                        label={
                          reminderStatus.notificationsEnabled
                            ? m.remindersPermissionOn
                            : m.remindersPermissionOff
                        }
                        tone={
                          reminderStatus.notificationsEnabled
                            ? 'green'
                            : 'destructive'
                        }
                      />
                      {!reminderStatus.notificationsEnabled &&
                      onEnableNotifications ? (
                        <Button
                          testID="reminders-enable-notifications"
                          label={m.remindersEnableNotifications}
                          size="sm"
                          variant="ghost"
                          disabled={permissionLock.isLocked}
                          onPress={handleEnableNotifications}
                        />
                      ) : null}
                    </View>
                  ) : null}

                  {permissionError ? (
                    <Banner
                      testID="reminders-permission-error"
                      title={m.commonSomethingWentWrong}
                      description={permissionError.detail ?? undefined}
                      tone="error"
                    />
                  ) : null}

                  <Text variant="ui-sm">
                    {formatMessage(
                      m.remindersScheduledCount,
                      { count: reminderStatus.scheduledCount },
                      locale
                    )}
                  </Text>

                  <Text variant="small" tone="muted">
                    {reminderStatus.lastCheckedLabel
                      ? formatMessage(
                          m.remindersLastChecked,
                          { time: reminderStatus.lastCheckedLabel },
                          locale
                        )
                      : m.remindersNeverChecked}
                  </Text>

                  {reminderStatus.nextReminderLabel ? (
                    <Text variant="small" tone="muted">
                      {formatMessage(
                        m.remindersNext,
                        { time: reminderStatus.nextReminderLabel },
                        locale
                      )}
                    </Text>
                  ) : null}

                  {refreshError ? (
                    <Banner
                      testID="reminders-refresh-action-error"
                      title={m.remindersRefreshFailed}
                      description={refreshError.detail ?? undefined}
                      tone="error"
                    />
                  ) : reminderStatus.hasError ? (
                    <Text
                      testID="reminders-refresh-error"
                      variant="small"
                      tone="destructive"
                    >
                      {m.remindersRefreshFailed}
                    </Text>
                  ) : null}

                  {onRefresh ? (
                    <Button
                      testID="reminders-refresh"
                      label={
                        reminderStatus.isRefreshing
                          ? m.remindersRefreshing
                          : m.remindersRefresh
                      }
                      variant="outline"
                      loading={
                        reminderStatus.isRefreshing || refreshLock.isLocked
                      }
                      disabled={
                        reminderStatus.isRefreshing || refreshLock.isLocked
                      }
                      onPress={handleRefresh}
                      fullWidth
                    />
                  ) : null}
                </View>
              </Card>
            </Section>
          ) : null}

          <Text variant="small" tone="muted">
            {m.remindersSystemNote}
          </Text>
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen && !isNoPermission}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          touchedFieldsRef.current.clear();
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="reminders-discard-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  chip: {
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
});
