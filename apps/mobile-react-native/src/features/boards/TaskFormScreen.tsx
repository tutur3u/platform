import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  Checkbox,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Section,
  Select,
  Text,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { TaskPriority } from '../tasks/types';
import type { BoardAssignee, BoardListColumn } from './types';

export interface TaskFormValues {
  title: string;
  description: string;
  listId: string | null;
  priority: TaskPriority;
  startDateLabel: string | null;
  endDateLabel: string | null;
  assigneeIds: readonly string[];
}

export interface TaskFormScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  mode: 'create' | 'edit';
  values: TaskFormValues;
  lists: readonly BoardListColumn[];
  members: readonly BoardAssignee[];
  dateRangeError?: string | null;
  isDirty?: boolean;
  saving?: boolean;
  onChange: (next: TaskFormValues) => void;
  onPressStartDate: () => void;
  onPressEndDate: () => void;
  onSave: (values: TaskFormValues) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function TaskFormScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  mode,
  values,
  lists,
  members,
  dateRangeError,
  isDirty = false,
  saving = false,
  onChange,
  onPressStartDate,
  onPressEndDate,
  onSave,
  onSaveError,
  onBack,
  onRetry,
  errorDescription,
}: TaskFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [titleTouched, setTitleTouched] = useState(false);
  const [listTouched, setListTouched] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const listOptions = useMemo(
    () => lists.map((list) => ({ value: list.id, label: list.name })),
    [lists]
  );

  type PrioritySelectValue =
    | 'critical'
    | 'high'
    | 'normal'
    | 'low'
    | '__none__';

  const priorityOptions = useMemo<
    readonly { value: PrioritySelectValue; label: string }[]
  >(
    () => [
      { value: 'critical', label: m.tasksPriorityUrgent },
      { value: 'high', label: m.tasksPriorityHigh },
      { value: 'normal', label: m.tasksPriorityMedium },
      { value: 'low', label: m.tasksPriorityLow },
      { value: '__none__', label: m.taskBoardDetailPriorityNone },
    ],
    [m]
  );

  const titleMissing = values.title.trim().length === 0;
  const listMissing =
    values.listId === null || values.listId.trim().length === 0;
  const titleError =
    titleTouched && titleMissing
      ? m.taskBoardDetailTaskTitleRequired
      : undefined;
  const listError =
    listTouched && listMissing ? m.taskBoardDetailListRequired : undefined;

  const toggleAssignee = (memberId: string) => {
    if (isLocked) return;
    const exists = values.assigneeIds.includes(memberId);
    const nextIds = exists
      ? values.assigneeIds.filter((id) => id !== memberId)
      : [...values.assigneeIds, memberId];
    onChange({ ...values, assigneeIds: nextIds });
  };

  const handleBack = () => {
    if (!onBack || isLocked) return;
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      onBack();
    }
  };

  const handleSave = () => {
    setTitleTouched(true);
    setListTouched(true);
    if (isLocked || titleMissing || listMissing || Boolean(dateRangeError)) {
      return;
    }
    run(() => onSave(values));
  };

  return (
    <Screen
      title={
        mode === 'create'
          ? m.taskBoardDetailCreateTask
          : m.taskBoardDetailEditTask
      }
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={lists.length > 0 || values.title.trim().length > 0}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.taskBoardDetailNoListsTitle,
          errorTitle: m.taskBoardDetailLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          {dateRangeError ? (
            <Banner
              testID="task-form-date-error"
              tone="error"
              title={dateRangeError}
            />
          ) : null}

          <TextField
            testID="task-form-title"
            label={m.taskBoardDetailTaskTitleLabel}
            value={values.title}
            onChangeText={(title) => {
              setTitleTouched(true);
              onChange({ ...values, title });
            }}
            placeholder={m.taskBoardDetailTaskTitleHint}
            errorText={titleError}
            editable={!isLocked}
          />

          <TextArea
            testID="task-form-description"
            label={m.taskBoardDetailTaskDescriptionLabel}
            value={values.description}
            onChangeText={(description) => onChange({ ...values, description })}
            placeholder={m.taskBoardDetailTaskDescriptionHint}
            editable={!isLocked}
          />

          <Select
            testID="task-form-list"
            label={m.taskBoardDetailTaskListLabel}
            value={values.listId}
            options={listOptions}
            placeholder={m.taskBoardDetailTaskListSelect}
            errorText={listError}
            closeLabel={m.commonClose}
            disabled={isLocked}
            onChange={(listId) => {
              setListTouched(true);
              onChange({ ...values, listId });
            }}
          />

          <Select<PrioritySelectValue>
            testID="task-form-priority"
            label={m.taskBoardDetailPriority}
            value={values.priority ?? '__none__'}
            options={priorityOptions}
            placeholder={m.placeholderSelectPriority}
            closeLabel={m.commonClose}
            disabled={isLocked}
            onChange={(priority) =>
              onChange({
                ...values,
                priority: priority === '__none__' ? null : priority,
              })
            }
          />

          <Section title={m.taskBoardDetailTaskDates} grouped={false}>
            <View style={[styles.row, { gap: theme.space['3'] }]}>
              <DateField
                testID="task-form-start-date"
                style={styles.flex}
                label={m.taskBoardDetailTaskStartDate}
                value={values.startDateLabel}
                placeholder={m.placeholderSelectDate}
                disabled={isLocked}
                onPress={onPressStartDate}
              />
              <DateField
                testID="task-form-end-date"
                style={styles.flex}
                label={m.taskBoardDetailTaskEndDate}
                value={values.endDateLabel}
                placeholder={m.placeholderSelectDate}
                disabled={isLocked}
                onPress={onPressEndDate}
              />
            </View>
          </Section>

          <Section title={m.taskBoardDetailTaskAssignees}>
            {members.length === 0 ? (
              <View style={{ padding: theme.space['4'] }}>
                <Text variant="body-sm" tone="muted">
                  {m.placeholderSelectAssignee}
                </Text>
              </View>
            ) : (
              members.map((member, idx) => {
                const checked = values.assigneeIds.includes(member.id);
                return (
                  <View
                    key={member.id}
                    style={[
                      styles.memberRow,
                      {
                        paddingHorizontal: theme.space['4'],
                        paddingVertical: theme.space['2'],
                        borderBottomWidth:
                          idx < members.length - 1
                            ? StyleSheet.hairlineWidth
                            : 0,
                        borderBottomColor: theme.colors.border,
                        gap: theme.space['3'],
                      },
                    ]}
                  >
                    <Avatar
                      name={member.name}
                      uri={member.avatarUrl}
                      size={30}
                    />
                    <View style={styles.flex}>
                      <Checkbox
                        testID={`task-form-assignee-${member.id}`}
                        checked={checked}
                        label={member.name}
                        disabled={isLocked}
                        onChange={() => toggleAssignee(member.id)}
                      />
                    </View>
                  </View>
                );
              })
            )}
          </Section>

          <Button
            testID="task-form-save"
            label={
              mode === 'create' ? m.taskBoardDetailCreateTask : m.commonSave
            }
            variant="primary"
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSave}
            fullWidth
          />
        </ScrollView>

        <Dialog
          testID="task-form-discard-dialog"
          visible={confirmDiscard}
          title={m.taskDetailDiscardTitle}
          description={m.taskDetailDiscardDescription}
          confirmLabel={m.taskDetailDiscardAction}
          cancelLabel={m.taskDetailKeepEditing}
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row' },
  memberRow: { flexDirection: 'row', alignItems: 'center' },
});
