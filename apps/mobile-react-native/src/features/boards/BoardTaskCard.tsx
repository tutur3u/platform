import React from 'react';
import { progressLabel } from '../tasks/subtasks';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Card,
  Checkbox,
  IconButton,
  Text,
  useTheme,
} from '../../ui';
import { priorityLabel, priorityTone } from '../tasks/types';
import type { BoardTaskItem } from './types';

export interface BoardTaskCardProps {
  task: BoardTaskItem;
  locale: Locale;
  onPress: () => void;
  onToggleComplete?: () => void;
  onMove?: () => void;
  /** A move is on its way, so no other can start. */
  moveDisabled?: boolean;
}

export function BoardTaskCard({
  task,
  locale,
  onPress,
  onToggleComplete,
  onMove,
  moveDisabled = false,
}: BoardTaskCardProps) {
  const theme = useTheme();
  const progress = progressLabel(locale, task.subtaskProgress);
  const m = getMessages(locale);

  return (
    <Card>
      <View style={[styles.row, { gap: theme.space['2'] }]}>
        {onToggleComplete ? (
          <Checkbox
            testID={`board-task-check-${task.id}`}
            checked={Boolean(task.completed)}
            accessibilityLabel={m.taskCompleteAction}
            onChange={onToggleComplete}
          />
        ) : null}
        <Pressable
          testID={`board-task-${task.id}`}
          accessibilityRole="button"
          accessibilityLabel={[task.title, progress].filter(Boolean).join(', ')}
          onPress={onPress}
          style={[styles.body, { gap: theme.space['1.5'] }]}
        >
          <Text variant="ui" strikeThrough={Boolean(task.completed)}>
            {task.title}
          </Text>
          <View style={[styles.meta, { gap: theme.space['1.5'] }]}>
            {progress ? <Badge label={progress} tone="neutral" calm /> : null}
            {task.priority !== null ? (
              <Badge
                label={priorityLabel(task.priority, locale)}
                tone={priorityTone(task.priority)}
              />
            ) : null}
            {task.endDateLabel ? (
              <Badge label={task.endDateLabel} tone="blue" calm />
            ) : null}
            {task.labels?.map((label) => (
              <Badge
                key={label.id}
                label={label.name}
                tone={label.tone ?? 'purple'}
                calm
              />
            ))}
          </View>
          {task.assignees && task.assignees.length > 0 ? (
            <View style={[styles.assignees, { gap: theme.space['1'] }]}>
              {task.assignees.slice(0, 3).map((person) => (
                <Avatar
                  key={person.id}
                  name={person.name}
                  uri={person.avatarUrl}
                  size={24}
                />
              ))}
            </View>
          ) : null}
        </Pressable>
        {onMove ? (
          <IconButton
            testID={`board-task-move-${task.id}`}
            icon="swap-horizontal-outline"
            accessibilityLabel={`${m.taskBoardDetailMoveTask}, ${task.title}`}
            disabled={moveDisabled}
            onPress={onMove}
          />
        ) : null}
      </View>
    </Card>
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
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  assignees: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
