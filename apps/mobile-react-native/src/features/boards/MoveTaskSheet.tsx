import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import { ListRow, Sheet, Text } from '../../ui';
import type { BoardListColumn, BoardTaskItem } from './types';

/** Chooses another list of the board for a task. */
export function MoveTaskSheet({
  task,
  lists,
  locale,
  onMove,
  onClose,
}: {
  readonly task: BoardTaskItem | null;
  readonly lists: readonly BoardListColumn[];
  readonly locale: Locale;
  readonly onMove: (task: BoardTaskItem, listId: string) => void;
  readonly onClose: () => void;
}) {
  const m = getMessages(locale);
  const targets = lists.filter(
    ({ id, archived }) => id !== task?.listId && !archived
  );
  return (
    <Sheet
      testID="move-task-sheet"
      visible={task !== null}
      onClose={onClose}
      title={m.taskBoardDetailMoveTask}
      closeLabel={m.commonClose}
    >
      {targets.length === 0 ? (
        <Text tone="muted">{m.taskBoardDetailNoMoveTargets}</Text>
      ) : null}
      {targets.map(({ id, name }, index) => (
        <ListRow
          key={id}
          testID={`move-task-to-${id}`}
          title={name}
          divider={index < targets.length - 1}
          onPress={() => {
            onClose();
            if (task) onMove(task, id);
          }}
        />
      ))}
    </Sheet>
  );
}
