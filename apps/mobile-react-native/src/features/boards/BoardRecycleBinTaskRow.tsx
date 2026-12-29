import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Checkbox, Text, useTheme } from '../../ui';
import { priorityLabel, priorityTone } from '../tasks/types';
import {
  formatRecycleBinDeletedTime,
  mapLabelColorToHue,
  type RecycleBinTask,
} from './boardTrashTypes';

export interface BoardRecycleBinTaskRowProps {
  task: RecycleBinTask;
  listName?: string | null;
  selected: boolean;
  selectable: boolean;
  disabled?: boolean;
  failedMessage?: string | null;
  locale?: Locale;
  now?: Date;
  onToggleSelect?: (selected: boolean) => void;
}

export function BoardRecycleBinTaskRow({
  task,
  listName,
  selected,
  selectable,
  disabled = false,
  failedMessage,
  locale = 'en',
  now = new Date(),
  onToggleSelect,
}: BoardRecycleBinTaskRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const taskName = task.name?.trim() || m.taskBoardDetailUntitledTask;
  const resolvedListName = (listName ?? task.listName)?.trim() || null;
  const validLabels = (task.labels ?? [])
    .filter((label) => label.name.trim().length > 0)
    .slice(0, 3);
  const projects = task.projects ?? [];
  const firstProjectName =
    projects.length === 1 ? projects[0]?.name?.trim() || null : null;
  const deletedLabel =
    task.deletedAtLabel?.trim() ||
    formatRecycleBinDeletedTime(task.deletedAt, now, locale);

  const handleToggle = () => {
    if (!selectable || disabled || !onToggleSelect) return;
    onToggleSelect(!selected);
  };

  return (
    <View
      testID={`recycle-bin-task-row-${task.id}`}
      style={[
        styles.row,
        {
          opacity: disabled ? 0.5 : 1,
          borderLeftWidth: 3,
          borderLeftColor: selected
            ? theme.colors.primary
            : failedMessage
              ? theme.colors.destructive
              : theme.colors.border,
          backgroundColor: selected ? theme.colors.accent : 'transparent',
          paddingHorizontal: theme.space['2'],
          paddingVertical: theme.space['3'],
          gap: theme.space['2'],
        },
      ]}
    >
      {selectable && onToggleSelect ? (
        <Checkbox
          testID={`recycle-bin-task-check-${task.id}`}
          checked={selected}
          disabled={disabled}
          accessibilityLabel={`${m.taskBoardDetailSelectTask}: ${taskName}`}
          onChange={onToggleSelect}
        />
      ) : null}

      <Pressable
        disabled={!selectable || disabled}
        accessibilityRole={selectable ? 'checkbox' : 'text'}
        accessibilityState={
          selectable ? { checked: selected, disabled } : undefined
        }
        accessibilityLabel={taskName}
        onPress={selectable ? handleToggle : undefined}
        style={[styles.body, { gap: theme.space['1.5'] }]}
      >
        <Text variant="ui" numberOfLines={2}>
          {taskName}
        </Text>

        <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
          {task.priority !== null ? (
            <Badge
              label={priorityLabel(task.priority, locale)}
              tone={priorityTone(task.priority)}
              calm
            />
          ) : null}
          {resolvedListName ? (
            <Badge
              label={formatMessage(
                m.taskBoardDetailFromList,
                { list: resolvedListName },
                locale
              )}
              tone="purple"
              calm
            />
          ) : null}
          {validLabels.map((label) => (
            <Badge
              key={label.id}
              label={label.name.trim()}
              tone={label.tone ?? mapLabelColorToHue(label.color)}
              calm
            />
          ))}
          {task.estimationPoints != null ? (
            <Badge
              label={formatMessage(
                m.taskBoardDetailPoints,
                { count: task.estimationPoints },
                locale
              )}
              tone="blue"
              calm
            />
          ) : null}
          {projects.length > 0 ? (
            <Badge
              label={
                firstProjectName
                  ? firstProjectName
                  : formatMessage(
                      m.taskBoardDetailNProjects,
                      { count: projects.length },
                      locale
                    )
              }
              tone="teal"
              calm
            />
          ) : null}
        </View>

        <View style={[styles.timeRow, { gap: theme.space['1'] }]}>
          <Ionicons
            name="trash-outline"
            size={12}
            color={theme.colors.mutedForeground}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text variant="small" tone="muted">
            {deletedLabel}
          </Text>
        </View>

        {failedMessage ? (
          <Text
            testID={`recycle-bin-task-error-${task.id}`}
            variant="small"
            tone="destructive"
            accessibilityRole="alert"
          >
            {failedMessage}
          </Text>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  body: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
