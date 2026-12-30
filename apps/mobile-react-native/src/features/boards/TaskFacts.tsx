import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { ListRow, Section, Text, useTheme } from '../../ui';
import { priorityLabel } from '../tasks/types';
import type { BoardTaskItem } from './types';

/** What a task says, to read. Changes are made in the task's form. */
export function TaskFacts({
  task,
  boardName,
  listName,
  locale,
}: {
  readonly task: BoardTaskItem;
  readonly boardName?: string;
  readonly listName?: string;
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const none = m.taskBoardDetailNone;
  const rows = [
    { id: 'board', title: m.taskFormBoard, value: boardName ?? none },
    {
      id: 'list',
      title: m.taskBoardDetailTaskListLabel,
      value: listName ?? none,
    },
    {
      id: 'priority',
      title: m.taskBoardDetailPriority,
      value: priorityLabel(task.priority, locale),
    },
    {
      id: 'start',
      title: m.taskBoardDetailTaskStartDate,
      value: task.startDateLabel ?? m.taskBoardDetailNoDate,
    },
    {
      id: 'end',
      title: m.taskBoardDetailTaskEndDate,
      value: task.endDateLabel ?? m.taskBoardDetailNoDate,
    },
  ];
  return (
    <>
      <View style={{ gap: theme.space['2'] }}>
        <Text testID="task-facts-title" variant="heading" selectable>
          {task.title}
        </Text>
        {task.description ? (
          <Text testID="task-facts-description" selectable>
            {task.description}
          </Text>
        ) : null}
      </View>
      <Section>
        {rows.map(({ id, title, value }, index) => (
          <ListRow
            key={id}
            testID={`task-facts-${id}`}
            title={title}
            value={value}
            divider={index < rows.length - 1}
          />
        ))}
      </Section>
    </>
  );
}
