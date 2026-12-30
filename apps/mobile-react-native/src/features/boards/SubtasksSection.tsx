import React, { useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Checkbox,
  IconButton,
  ListRow,
  Section,
  Select,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { subtaskMessages } from '../tasks/subtaskMessages';
import {
  attachableTasks,
  subtaskProgress,
  type LinkedTask,
  type SubtaskChange,
  type SubtaskDetail,
} from '../tasks/subtasks';
import { TASK_TITLE_MAX_LENGTH } from './boardTrashTypes';
import type { RelatedTaskLink } from './types';

function metadata(task: LinkedTask) {
  const ticket =
    task.display_number == null
      ? null
      : `${task.ticket_prefix ? task.ticket_prefix + '-' : '#'}${task.display_number}`;
  return [task.board_name, ticket].filter(Boolean).join(' · ');
}

export function SubtasksSection({
  detail,
  locale,
  readOnly,
  onOpen,
}: {
  detail: SubtaskDetail;
  locale: Locale;
  readOnly: boolean;
  onOpen?: (link: RelatedTaskLink) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const labels = subtaskMessages[locale];
  const {
    childTasks,
    parentTask,
    canEdit,
    onChange,
    canDetach = true,
  } = detail;
  // Typed text stays in sight while nothing can be sent.
  const create = readOnly && !detail.create?.title ? null : detail.create;
  const { completed, total } = subtaskProgress(childTasks);
  const [failed, setFailed] = useState<SubtaskDetail | null>(null);
  const writable = !readOnly && onChange && canEdit?.(detail.taskId);
  const lock = useSubmitLock({
    locked: !writable || failed === detail || detail.create?.busy,
    onError: () => setFailed(detail),
  });
  const submit = (change: SubtaskChange) => {
    if (!onChange || !canEdit?.(change.childId)) return;
    lock.run(async () => {
      setFailed(null);
      await onChange(change);
    });
  };
  const options = writable ? attachableTasks(detail) : [];
  const title = (task: LinkedTask) =>
    task.name.trim() || m.taskBoardDetailUntitledTask;

  function row(task: LinkedTask, parent: boolean) {
    const name = title(task);
    const editable = !parent && writable && canEdit?.(task.id);
    const relationLabel = parent ? m.taskBoardDetailParentTask : labels.title;
    const state = task.completed
      ? m.taskCollabCompleted
      : m.taskCollabIncomplete;
    const action = task.completed
      ? m.taskBoardDetailReopenTask
      : m.taskCompleteAction;
    return (
      <View
        key={task.id}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: theme.space['2'],
        }}
      >
        {editable ? (
          <Checkbox
            testID={`subtask-toggle-${task.id}`}
            checked={Boolean(task.completed)}
            accessibilityLabel={`${action}, ${name}`}
            disabled={lock.isLocked}
            onChange={(checked) =>
              submit({
                action: 'complete',
                childId: task.id,
                completed: checked,
              })
            }
          />
        ) : null}
        <View style={{ flex: 1 }}>
          <ListRow
            testID={`subtask-open-${task.id}`}
            title={name}
            subtitle={[metadata(task), editable ? null : state]
              .filter(Boolean)
              .join(' · ')}
            showChevron={Boolean(onOpen)}
            onPress={
              onOpen
                ? () =>
                    onOpen({
                      id: task.id,
                      boardId: task.board_id,
                      title: name,
                      relationLabel,
                    })
                : undefined
            }
          />
        </View>
        {editable && canDetach ? (
          <IconButton
            testID={`subtask-detach-${task.id}`}
            icon="unlink-outline"
            accessibilityLabel={`${labels.detach}, ${name}`}
            disabled={lock.isLocked}
            onPress={() => submit({ action: 'detach', childId: task.id })}
          />
        ) : null}
      </View>
    );
  }

  return (
    <>
      {parentTask ? (
        <Section title={m.taskBoardDetailParentTask}>
          {row(parentTask, true)}
        </Section>
      ) : null}
      <Section
        title={labels.title}
        trailing={
          total ? <Text variant="ui">{`${completed}/${total}`}</Text> : null
        }
      >
        {childTasks.map((child) => row(child, false))}
        {!total || options.length || failed || create ? (
          <View style={{ padding: theme.space['3'], gap: theme.space['2'] }}>
            {!total ? <Text tone="muted">{labels.empty}</Text> : null}
            {options.length ? (
              <Select
                testID="subtask-attach"
                value={null}
                placeholder={labels.attach}
                closeLabel={m.commonClose}
                disabled={lock.isLocked}
                options={options.map((task) => ({
                  value: task.id,
                  label: title(task),
                  description: metadata(task),
                }))}
                onChange={(childId) => submit({ action: 'attach', childId })}
              />
            ) : null}
            {create ? (
              <>
                <TextField
                  testID="subtask-new-title"
                  value={create.title}
                  onChangeText={create.onChangeTitle}
                  placeholder={labels.newTitle}
                  maxLength={TASK_TITLE_MAX_LENGTH}
                  editable={!readOnly && !create.busy}
                  onSubmitEditing={create.onSubmit}
                />
                <Button
                  testID="subtask-add"
                  label={labels.add}
                  variant="secondary"
                  icon="add"
                  loading={create.busy}
                  disabled={readOnly || !create.title.trim()}
                  onPress={create.onSubmit}
                />
              </>
            ) : null}
            {failed ? (
              <Text accessibilityRole="alert" tone="destructive">
                {labels.error}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Section>
    </>
  );
}
