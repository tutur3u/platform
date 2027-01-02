import React from 'react';
import { progressLabel } from './subtasks';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  Checkbox,
  IconButton,
  Text,
  useTheme,
  type IconName,
  type SorbetHueName,
} from '../../ui';
import {
  priorityLabel,
  priorityTone,
  type MyTaskItem,
  type MyTaskSectionId,
} from './types';

export function taskSectionMeta(
  section: MyTaskSectionId,
  locale: Locale
): { title: string; icon: IconName; tone: SorbetHueName } {
  const m = getMessages(locale);
  switch (section) {
    case 'overdue':
      return {
        title: m.tasksOverdue,
        icon: 'alert-circle-outline',
        tone: 'red',
      };
    case 'today':
      return {
        title: m.tasksTodaySection,
        icon: 'sunny-outline',
        tone: 'orange',
      };
    case 'upcoming':
      return { title: m.tasksUpcoming, icon: 'calendar-outline', tone: 'blue' };
    case 'noDate':
      return {
        title: m.tasksNoDateSection,
        icon: 'remove-circle-outline',
        tone: 'gray',
      };
    case 'completed':
      return {
        title: m.tasksCompleted,
        icon: 'checkmark-circle-outline',
        tone: 'green',
      };
  }
}

export interface MyTaskCardProps {
  task: MyTaskItem;
  locale: Locale;
  /** Without these the card only shows the task. */
  onOpen?: () => void;
  onComplete?: () => void;
  onSnooze?: () => void;
}

export function MyTaskCard({
  task,
  locale,
  onOpen,
  onComplete,
  onSnooze,
}: MyTaskCardProps) {
  const theme = useTheme();
  const progress = progressLabel(locale, task.subtaskProgress);
  const m = getMessages(locale);
  const done = Boolean(task.completed || task.section === 'completed');

  return (
    <Card>
      <View style={[styles.taskRow, { gap: theme.space['2'] }]}>
        {onComplete ? (
          <Checkbox
            testID={`my-task-check-${task.id}`}
            checked={done}
            disabled={task.pending}
            accessibilityLabel={formatMessage(
              done ? m.taskMarkNotDone : m.taskMarkDone,
              { title: task.title }
            )}
            onChange={onComplete}
          />
        ) : null}
        <Pressable
          testID={`my-task-card-${task.id}`}
          accessibilityRole={onOpen ? 'button' : 'text'}
          disabled={!onOpen}
          accessibilityLabel={[task.title, progress, task.mark]
            .filter(Boolean)
            .join(', ')}
          onPress={onOpen}
          style={[styles.flex, styles.pressableBody, { gap: theme.space['1'] }]}
        >
          <Text variant="ui" strikeThrough={done}>
            {task.title}
          </Text>
          <View style={[styles.metaRow, { gap: theme.space['1.5'] }]}>
            {task.boardName ? (
              <Badge label={task.boardName} tone="neutral" calm />
            ) : null}
            {task.dueDateLabel ? (
              <Badge
                label={task.dueDateLabel}
                tone={task.section === 'overdue' ? 'red' : 'blue'}
                calm
              />
            ) : null}
            {task.mark ? <Badge label={task.mark} tone="neutral" calm /> : null}
            {progress ? <Badge label={progress} tone="neutral" calm /> : null}
            {task.priority !== null ? (
              <Badge
                label={priorityLabel(task.priority, locale)}
                tone={priorityTone(task.priority)}
              />
            ) : null}
          </View>
        </Pressable>
        {onSnooze && task.section !== 'completed' ? (
          <IconButton
            testID={`my-task-snooze-${task.id}`}
            icon="time-outline"
            accessibilityLabel={m.taskSnoozeAction}
            onPress={onSnooze}
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  pressableBody: {
    minHeight: 44,
    justifyContent: 'center',
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
