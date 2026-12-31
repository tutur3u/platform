import React from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, Text, useTheme } from '../../ui';
import { BoardTaskCard } from './BoardTaskCard';
import type { BoardListColumn, BoardTaskItem } from './types';

export interface BoardKanbanColumnProps {
  list: BoardListColumn;
  tasks: readonly BoardTaskItem[];
  locale: Locale;
  isFiltering: boolean;
  onOpenTask: (task: BoardTaskItem) => void;
  onToggleTaskComplete?: (task: BoardTaskItem) => void;
  onCreateTask?: (listId: string) => void;
  onMoveTask?: (task: BoardTaskItem) => void;
  moveDisabled?: boolean;
  /** Not every task was read, so the number is the least there are. */
  partial?: boolean;
  refreshControl?: React.ComponentProps<typeof FlatList>['refreshControl'];
}

export function BoardKanbanColumn({
  list,
  tasks,
  locale,
  isFiltering,
  onOpenTask,
  onToggleTaskComplete,
  onCreateTask,
  onMoveTask,
  moveDisabled,
  partial = false,
  refreshControl,
}: BoardKanbanColumnProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View
      testID={`kanban-column-${list.id}`}
      style={[
        styles.column,
        {
          backgroundColor: theme.colors.surfaceSunken,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.lg,
          padding: theme.space['3'],
          gap: theme.space['2'],
        },
      ]}
    >
      <View style={[styles.header, { gap: theme.space['2'] }]}>
        <Text variant="ui" style={styles.flex} numberOfLines={1}>
          {list.name}
        </Text>
        <Badge
          label={`${tasks.length}${partial ? '+' : ''}`}
          tone={list.tone ?? 'gray'}
          calm
        />
      </View>
      <FlatList
        data={tasks}
        refreshControl={refreshControl}
        keyExtractor={(task) => task.id}
        contentContainerStyle={{ gap: theme.space['2'] }}
        ListEmptyComponent={
          <Text variant="body-sm" tone="muted" align="center">
            {partial
              ? m.taskNoneLoaded
              : isFiltering
                ? m.taskBoardDetailNoMatchingTasks
                : m.taskBoardDetailNoTasksInList}
          </Text>
        }
        renderItem={({ item }) => (
          <BoardTaskCard
            task={item}
            locale={locale}
            onPress={() => onOpenTask(item)}
            onToggleComplete={
              onToggleTaskComplete
                ? () => onToggleTaskComplete(item)
                : undefined
            }
            onMove={onMoveTask ? () => onMoveTask(item) : undefined}
            moveDisabled={moveDisabled}
          />
        )}
      />
      {onCreateTask ? (
        <Button
          testID={`kanban-add-task-${list.id}`}
          label={m.taskBoardDetailCreateTask}
          variant="outline"
          size="sm"
          icon="add"
          onPress={() => onCreateTask(list.id)}
          fullWidth
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  column: { width: 288, borderWidth: 1 },
  header: { flexDirection: 'row', alignItems: 'center' },
});
