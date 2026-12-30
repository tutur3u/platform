import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { validateGoalForm } from '../../logic/time-tracker/validation';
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
  Select,
  Sheet,
  Switch,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { extractSafeErrorMessage } from './errorMessage';
import type {
  TimeGoalCategoryOption,
  TimeGoalCreatePayload,
  TimeGoalItem,
  TimeGoalPatchPayload,
  TimeGoalSavePayload,
} from './types';

export interface TimeGoalsScreenProps {
  /** Account and workspace scope key; changing it closes overlays, drops drafts, and ignores late results. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  goals: readonly TimeGoalItem[];
  categories: readonly TimeGoalCategoryOption[];
  canManage?: boolean;
  onSaveGoal?: (
    payload: TimeGoalSavePayload,
    goalId?: string
  ) => void | Promise<void>;
  onDeleteGoal?: (goalId: string) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const GENERAL_CATEGORY_VALUE = 'general';

export function TimeGoalsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  goals,
  categories,
  canManage = true,
  onSaveGoal,
  onDeleteGoal,
  onBack,
  onRetry,
  errorDescription,
}: TimeGoalsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [sheetMode, setSheetMode] = useState<'closed' | 'create' | 'edit'>(
    'closed'
  );
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [retainedEditingGoal, setRetainedEditingGoal] =
    useState<TimeGoalItem | null>(null);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [weeklyError, setWeeklyError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deletingGoal, setDeletingGoal] = useState<TimeGoalItem | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const prevScopeRef = useRef(scopeKey);
  const activeSaveScopeRef = useRef<string | null>(null);
  const activeDeleteScopeRef = useRef<string | null>(null);

  const liveEditingGoal = useMemo(
    () =>
      sheetMode === 'edit' && editingGoalId
        ? (goals.find((g) => g.id === editingGoalId) ?? null)
        : null,
    [sheetMode, editingGoalId, goals]
  );

  useEffect(() => {
    if (sheetMode !== 'edit') return;
    if (liveEditingGoal) {
      setRetainedEditingGoal((prev) =>
        prev === liveEditingGoal ? prev : liveEditingGoal
      );
    }
  }, [sheetMode, liveEditingGoal]);

  const editingGoal =
    sheetMode === 'edit' ? (liveEditingGoal ?? retainedEditingGoal) : null;

  const sheetOpen =
    sheetMode === 'create' || (sheetMode === 'edit' && editingGoal !== null);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    activeSaveScopeRef.current = null;
    activeDeleteScopeRef.current = null;
    setSheetMode('closed');
    setEditingGoalId(null);
    setRetainedEditingGoal(null);
    setDailyError(null);
    setWeeklyError(null);
    setFormError(null);
    setActionError(null);
    setDeletingGoal(null);
    setConfirmDiscardOpen(false);
  }, [scopeKey]);

  useEffect(() => {
    if (!canManage || status === 'no-permission') {
      setSheetMode('closed');
      setEditingGoalId(null);
      setRetainedEditingGoal(null);
      setDeletingGoal(null);
      setConfirmDiscardOpen(false);
      setFormError(null);
    }
  }, [canManage, status]);

  const sourceDraft = useMemo(
    () =>
      editingGoal
        ? {
            categoryValue: editingGoal.categoryId ?? GENERAL_CATEGORY_VALUE,
            dailyInput: String(editingGoal.dailyTargetMinutes),
            weeklyInput:
              editingGoal.weeklyTargetMinutes !== undefined &&
              editingGoal.weeklyTargetMinutes !== null
                ? String(editingGoal.weeklyTargetMinutes)
                : '',
            isActive: editingGoal.isActive,
          }
        : {
            categoryValue: GENERAL_CATEGORY_VALUE,
            dailyInput: '480',
            weeklyInput: '',
            isActive: true,
          },
    [editingGoal]
  );

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: sheetOpen,
    identity: sheetOpen
      ? `${scopeKey}::${editingGoal?.id ?? 'new-goal'}`
      : `${scopeKey}::closed`,
  });
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (activeSaveScopeRef.current !== scopeKeyRef.current) return;
      setFormError(extractSafeErrorMessage(error, m.timerGoalsOperationFailed));
    },
  });
  const deleteLock = useSubmitLock({
    onError: (error) => {
      if (activeDeleteScopeRef.current !== scopeKeyRef.current) return;
      setDeletingGoal(null);
      setActionError(
        extractSafeErrorMessage(error, m.timerGoalsOperationFailed)
      );
    },
  });

  const categoryOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: GENERAL_CATEGORY_VALUE, label: m.timerGoalsGeneral },
      ...categories.map((cat) => ({ value: cat.id, label: cat.name })),
    ],
    [categories, m.timerGoalsGeneral]
  );

  const openCreate = () => {
    if (!canManage) return;
    setEditingGoalId(null);
    setRetainedEditingGoal(null);
    setDailyError(null);
    setWeeklyError(null);
    setFormError(null);
    setActionError(null);
    setSheetMode('create');
  };

  const openEdit = (goal: TimeGoalItem) => {
    if (!canManage) return;
    setEditingGoalId(goal.id);
    setRetainedEditingGoal(goal);
    setDailyError(null);
    setWeeklyError(null);
    setFormError(null);
    setActionError(null);
    setSheetMode('edit');
  };

  const requestCloseSheet = () => {
    if (saveLock.isLocked) return;
    if (draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    setFormError(null);
    setSheetMode('closed');
    setEditingGoalId(null);
    setRetainedEditingGoal(null);
  };

  const handleSave = () => {
    if (!canManage || !onSaveGoal) return;
    const submitted = latestRef.current;
    const validated = validateGoalForm({
      categorySelection: submitted.categoryValue,
      dailyText: submitted.dailyInput,
      weeklyText: submitted.weeklyInput,
      isActive: submitted.isActive,
    });

    if (!validated.ok) {
      if (validated.errorKey === 'timerGoalsDailyValidation') {
        setDailyError(m.timerGoalsDailyValidation);
        const weeklyCheck = validateGoalForm({
          categorySelection: submitted.categoryValue,
          dailyText: '1',
          weeklyText: submitted.weeklyInput,
          isActive: submitted.isActive,
        });
        setWeeklyError(weeklyCheck.ok ? null : m.timerGoalsWeeklyValidation);
      } else {
        setDailyError(null);
        setWeeklyError(m.timerGoalsWeeklyValidation);
      }
      return;
    }

    setDailyError(null);
    setWeeklyError(null);
    setFormError(null);
    const submittedScope = scopeKey;
    const targetId = editingGoal?.id;

    let payload: TimeGoalSavePayload;
    if (editingGoal) {
      const origCategoryId = editingGoal.categoryId ?? null;
      const origWeekly = editingGoal.weeklyTargetMinutes ?? null;
      const patch: {
        categoryId?: string | null;
        dailyGoalMinutes?: number;
        weeklyGoalMinutes?: number | null;
        isActive?: boolean;
      } = {};
      if (validated.categoryId !== origCategoryId) {
        patch.categoryId = validated.categoryId;
      }
      if (validated.dailyGoalMinutes !== editingGoal.dailyTargetMinutes) {
        patch.dailyGoalMinutes = validated.dailyGoalMinutes;
      }
      if (validated.weeklyGoalMinutes !== origWeekly) {
        patch.weeklyGoalMinutes = validated.weeklyGoalMinutes;
      }
      if (validated.isActive !== editingGoal.isActive) {
        patch.isActive = validated.isActive;
      }
      if (Object.keys(patch).length === 0) {
        setSheetMode('closed');
        setEditingGoalId(null);
        setRetainedEditingGoal(null);
        return;
      }
      payload = patch as TimeGoalPatchPayload;
    } else {
      const createBody: TimeGoalCreatePayload = {
        dailyGoalMinutes: validated.dailyGoalMinutes,
        isActive: validated.isActive,
        ...(validated.categoryId !== null
          ? { categoryId: validated.categoryId }
          : {}),
        ...(validated.weeklyGoalMinutes !== null
          ? { weeklyGoalMinutes: validated.weeklyGoalMinutes }
          : {}),
      };
      payload = createBody;
    }

    activeSaveScopeRef.current = submittedScope;

    saveLock.run(async () => {
      await onSaveGoal(payload, targetId);
      if (scopeKeyRef.current !== submittedScope) return;
      if (latestRef.current === submitted) {
        draft.reset(submitted);
        setSheetMode('closed');
        setEditingGoalId(null);
        setRetainedEditingGoal(null);
      }
    });
  };

  const handleConfirmDelete = () => {
    if (!canManage || !onDeleteGoal || !deletingGoal) return;
    const targetId = deletingGoal.id;
    const submittedScope = scopeKey;
    activeDeleteScopeRef.current = submittedScope;
    setActionError(null);
    deleteLock.run(async () => {
      await onDeleteGoal(targetId);
      if (scopeKeyRef.current !== submittedScope) return;
      setDeletingGoal(null);
    });
  };

  const canCreate =
    canManage && Boolean(onSaveGoal) && status !== 'no-permission';

  const deletingGoalName = deletingGoal
    ? deletingGoal.categoryName?.trim() || m.timerGoalsGeneral
    : '';

  return (
    <Screen
      title={m.timerGoalsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canCreate ? (
          <IconButton
            testID="timer-goals-add"
            icon="add"
            variant="primary"
            accessibilityLabel={m.timerGoalsAdd}
            onPress={openCreate}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={goals.length > 0}
        errorBanner={errorBanner}
        emptyIcon="flag-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? openCreate : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.timerGoalsEmptyTitle,
          emptyDescription: m.timerGoalsEmptyDescription,
          emptyActionLabel: canCreate ? m.timerGoalsCreate : undefined,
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
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
        >
          {actionError ? (
            <Banner
              testID="time-goal-action-error"
              title={actionError}
              tone="error"
            />
          ) : null}

          {goals.length === 0 ? (
            <EmptyState
              icon="flag-outline"
              title={m.timerGoalsEmptyTitle}
              description={m.timerGoalsEmptyDescription}
              actionLabel={canCreate ? m.timerGoalsCreate : undefined}
              onAction={canCreate ? openCreate : undefined}
            />
          ) : (
            goals.map((goal) => {
              const title = goal.categoryName ?? m.timerGoalsGeneral;
              const clampedDaily = Math.max(
                0,
                Math.min(100, goal.dailyPercent)
              );
              const clampedWeekly =
                goal.weeklyPercent !== undefined && goal.weeklyPercent !== null
                  ? Math.max(0, Math.min(100, goal.weeklyPercent))
                  : null;
              return (
                <Card key={goal.id} testID={`time-goal-card-${goal.id}`}>
                  <View style={{ gap: theme.space['2'] }}>
                    <View style={[styles.headerRow, { gap: theme.space['2'] }]}>
                      <Text variant="ui" style={styles.flex} numberOfLines={1}>
                        {title}
                      </Text>
                      {goal.syncPending ? (
                        <Badge
                          testID={`time-goal-sync-${goal.id}`}
                          label={m.offlineEditQueued}
                          tone="orange"
                        />
                      ) : null}
                      <Badge
                        label={
                          goal.isActive
                            ? m.timerGoalsActive
                            : m.timerGoalsInactive
                        }
                        tone={goal.isActive ? 'green' : 'neutral'}
                      />
                    </View>

                    <View style={{ gap: theme.space['1'] }}>
                      <View style={styles.progressLabels}>
                        <Text variant="small" tone="muted">
                          {m.timerGoalsDailyProgress}
                        </Text>
                        <Text variant="numeric" tone="default">
                          {goal.dailyProgressLabel}
                        </Text>
                      </View>
                      <View
                        testID={`time-goal-daily-progress-${goal.id}`}
                        accessible
                        accessibilityRole="progressbar"
                        accessibilityLabel={`${title}, ${m.timerGoalsDailyProgress}, ${goal.dailyProgressLabel}`}
                        accessibilityValue={{
                          min: 0,
                          max: 100,
                          now: Math.round(clampedDaily),
                        }}
                        style={[
                          styles.progressTrack,
                          {
                            backgroundColor: theme.colors.surfaceSunken,
                            borderRadius: theme.radius.full,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.progressFill,
                            {
                              width: `${clampedDaily}%`,
                              backgroundColor: theme.colors.primary,
                              borderRadius: theme.radius.full,
                            },
                          ]}
                        />
                      </View>
                    </View>

                    {goal.weeklyProgressLabel && clampedWeekly !== null ? (
                      <View style={{ gap: theme.space['1'] }}>
                        <View style={styles.progressLabels}>
                          <Text variant="small" tone="muted">
                            {m.timerGoalsWeeklyProgress}
                          </Text>
                          <Text variant="numeric" tone="default">
                            {goal.weeklyProgressLabel}
                          </Text>
                        </View>
                        <View
                          testID={`time-goal-weekly-progress-${goal.id}`}
                          accessible
                          accessibilityRole="progressbar"
                          accessibilityLabel={`${title}, ${m.timerGoalsWeeklyProgress}, ${goal.weeklyProgressLabel}`}
                          accessibilityValue={{
                            min: 0,
                            max: 100,
                            now: Math.round(clampedWeekly),
                          }}
                          style={[
                            styles.progressTrack,
                            {
                              backgroundColor: theme.colors.surfaceSunken,
                              borderRadius: theme.radius.full,
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.progressFill,
                              {
                                width: `${clampedWeekly}%`,
                                backgroundColor: theme.hues.teal.fill,
                                borderRadius: theme.radius.full,
                              },
                            ]}
                          />
                        </View>
                      </View>
                    ) : null}

                    {canManage ? (
                      <View
                        style={[styles.actionsRow, { gap: theme.space['2'] }]}
                      >
                        {onSaveGoal ? (
                          <Button
                            testID={`time-goal-edit-${goal.id}`}
                            label={m.timerGoalsEdit}
                            size="sm"
                            variant="outline"
                            onPress={() => openEdit(goal)}
                          />
                        ) : null}
                        {onDeleteGoal ? (
                          <Button
                            testID={`time-goal-delete-${goal.id}`}
                            label={m.timerGoalsDelete}
                            size="sm"
                            variant="destructive"
                            disabled={deleteLock.isLocked}
                            onPress={() => {
                              setActionError(null);
                              setDeletingGoal(goal);
                            }}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                </Card>
              );
            })
          )}
        </ScrollView>
      </ScreenStateGate>

      <Sheet
        visible={sheetOpen}
        onClose={requestCloseSheet}
        dismissDisabled={saveLock.isLocked}
        title={editingGoal ? m.timerGoalsEditTitle : m.timerGoalsCreateTitle}
        closeLabel={m.commonClose}
        testID="time-goal-form-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          {formError ? (
            <Banner
              testID="time-goal-form-error"
              title={formError}
              tone="error"
            />
          ) : null}

          <Select<string>
            testID="time-goal-category-select"
            label={m.timerGoalsCategory}
            placeholder={m.timerSelectCategoryPlaceholder}
            closeLabel={m.commonClose}
            disabled={saveLock.isLocked}
            value={draft.values.categoryValue}
            options={categoryOptions}
            onChange={(next) => draft.updateField('categoryValue', next)}
          />

          <TextField
            testID="time-goal-daily-input"
            label={m.timerGoalsDailyMinutes}
            placeholder={m.timerGoalsDailyMinutes}
            keyboardType="number-pad"
            editable={!saveLock.isLocked}
            value={draft.values.dailyInput}
            errorText={dailyError ?? undefined}
            onChangeText={(next) => {
              setDailyError(null);
              draft.updateField('dailyInput', next);
            }}
          />

          <TextField
            testID="time-goal-weekly-input"
            label={m.timerGoalsWeeklyMinutesOptional}
            placeholder={m.timerGoalsWeeklyMinutesOptional}
            keyboardType="number-pad"
            editable={!saveLock.isLocked}
            value={draft.values.weeklyInput}
            errorText={weeklyError ?? undefined}
            onChangeText={(next) => {
              setWeeklyError(null);
              draft.updateField('weeklyInput', next);
            }}
          />

          <Switch
            testID="time-goal-active-switch"
            label={m.timerGoalsActiveLabel}
            disabled={saveLock.isLocked}
            value={draft.values.isActive}
            onValueChange={(next) => draft.updateField('isActive', next)}
          />

          <Button
            testID="time-goal-save"
            label={m.timerGoalsSave}
            variant="primary"
            loading={saveLock.isLocked}
            disabled={saveLock.isLocked}
            onPress={handleSave}
            fullWidth
          />
        </View>
      </Sheet>

      <Dialog
        visible={deletingGoal !== null}
        title={m.timerGoalsDeleteTitle}
        description={
          deletingGoalName
            ? `${deletingGoalName} — ${m.timerGoalsDeleteDescription}`
            : m.timerGoalsDeleteDescription
        }
        confirmLabel={m.timerGoalsDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleteLock.isLocked) setDeletingGoal(null);
        }}
        testID="time-goal-delete-dialog"
      />

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          draft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          setFormError(null);
          setSheetMode('closed');
          setEditingGoalId(null);
          setRetainedEditingGoal(null);
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="time-goal-discard-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  progressTrack: { height: 8, overflow: 'hidden' },
  progressFill: { height: 8 },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
});
