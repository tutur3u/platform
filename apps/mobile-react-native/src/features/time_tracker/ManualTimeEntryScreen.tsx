import React, { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Select,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { formatTimerDuration } from './timeCalculations';

export interface ManualTimeEntryDraft {
  title: string;
  description: string;
  categoryId: string | null;
  startMs: number;
  endMs: number;
}

export interface ManualTimeEntryScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  entryId?: string;
  categories: readonly SelectOption[];
  startMs: number;
  endMs: number;
  /** Optional precomputed duration in milliseconds supplied by time-tracker logic. */
  durationMs?: number;
  startLabel: string;
  endLabel: string;
  initialTitle?: string;
  initialDescription?: string;
  initialCategoryId?: string | null;
  /** Whether the backdated entry exceeds the workspace approval threshold (from time-tracker logic). */
  requiresApproval?: boolean;
  /** Workspace threshold in days (0 means every missed entry requires approval). */
  thresholdDays?: number | null;
  saving?: boolean;
  onPressStartTime: () => void;
  onPressEndTime: () => void;
  onSave: (draft: ManualTimeEntryDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function ManualTimeEntryScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  entryId = 'new',
  categories,
  startMs,
  endMs,
  durationMs,
  startLabel,
  endLabel,
  initialTitle = '',
  initialDescription = '',
  initialCategoryId = null,
  requiresApproval = false,
  thresholdDays = null,
  saving = false,
  onPressStartTime,
  onPressEndTime,
  onSave,
  onSaveError,
  onRetry,
  onBack,
}: ManualTimeEntryScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sourceDraft = useMemo(
    () => ({
      title: initialTitle,
      description: initialDescription,
      categoryId: initialCategoryId,
    }),
    [initialTitle, initialDescription, initialCategoryId]
  );

  const { values, isDirty, updateField } = useHydratedDraft({
    source: sourceDraft,
    ready: status === 'ready',
    identity: entryId,
  });

  const [submitted, setSubmitted] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const resolvedDurationMs = durationMs ?? endMs - startMs;
  const invalidRange = resolvedDurationMs <= 0;

  const thresholdMessage = requiresApproval
    ? thresholdDays === 0 || thresholdDays === null
      ? m.timerThresholdWarningAll
      : formatMessage(m.timerThresholdWarning, { days: thresholdDays }, locale)
    : null;

  const handleBack = () => {
    if (!onBack || isLocked) return;
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      onBack();
    }
  };

  const handleSave = () => {
    setSubmitted(true);
    if (isLocked || invalidRange) return;
    run(() =>
      onSave({
        title: values.title.trim() || m.timerWorkSession,
        description: values.description.trim(),
        categoryId: values.categoryId,
        startMs,
        endMs,
      })
    );
  };

  return (
    <Screen
      title={m.timerAddMissedEntry}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={categories.length > 0 || values.title.length > 0}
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
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
        >
          {thresholdMessage ? (
            <Banner
              testID="manual-time-threshold-banner"
              tone="warning"
              title={thresholdMessage}
            />
          ) : null}

          <TextField
            label={m.timerSessionTitle}
            value={values.title}
            onChangeText={(next) => updateField('title', next)}
            placeholder={m.inputPlaceholderTimeTitle}
            editable={!isLocked}
            testID="manual-time-title"
          />

          <TextArea
            label={m.timerDescription}
            value={values.description}
            onChangeText={(next) => updateField('description', next)}
            placeholder={m.inputPlaceholderTimeDescription}
            minHeight={112}
            editable={!isLocked}
            testID="manual-time-description"
          />

          <Select
            label={m.timerCategory}
            value={values.categoryId}
            options={categories}
            placeholder={m.timerSelectCategoryPlaceholder}
            closeLabel={m.commonClose}
            disabled={isLocked}
            onChange={(next) => updateField('categoryId', next)}
            testID="manual-time-category"
          />

          <DateField
            label={m.timerStartTime}
            value={startLabel}
            placeholder={m.timerSelectStartPlaceholder}
            disabled={isLocked}
            onPress={onPressStartTime}
            testID="manual-time-start"
          />

          <DateField
            label={m.timerEndTime}
            value={endLabel}
            placeholder={m.timerSelectEndPlaceholder}
            errorText={
              submitted && invalidRange ? m.timerEndAfterStartError : undefined
            }
            disabled={isLocked}
            onPress={onPressEndTime}
            testID="manual-time-end"
          />

          <Card>
            <View style={{ gap: theme.space['1'] }}>
              <Text variant="label" tone="muted">
                {m.timerDuration}
              </Text>
              <Text variant="heading" testID="manual-time-duration">
                {formatTimerDuration(
                  resolvedDurationMs,
                  m.timerInvalidDuration
                )}
              </Text>
            </View>
          </Card>

          <Button
            label={m.commonSave}
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSave}
            fullWidth
            testID="manual-time-save"
          />
        </ScrollView>

        <Dialog
          testID="manual-time-discard-dialog"
          visible={confirmDiscard}
          title={m.officeDiscardTitle}
          description={m.officeDiscardMessage}
          confirmLabel={m.officeDiscard}
          cancelLabel={m.commonCancel}
          destructive
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            onBack?.();
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}
