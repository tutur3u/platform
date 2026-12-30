import React, { useEffect, useSyncExternalStore } from 'react';
import { BackHandler } from 'react-native';
import type { TaskDetail } from '../../data/task-api';
import { TaskDetailScreen } from '../../features/boards/TaskDetailScreen';
import type { BoardTaskItem } from '../../features/boards/types';
import { getMessages, type Locale } from '../../l10n';
import { readableDescription } from '../../state/task-description';
import type { TaskDetailController } from '../../state/task-detail-controller';
import { lightTheme, type SorbetHueName } from '../../ui';
import { taskReason } from '../taskMessages';

const isHue = (color: string | null): color is SorbetHueName =>
  color !== null && Object.hasOwn(lightTheme.hues, color);

/** A day that a task starts or ends with needs no time beside it. */
function dateLabel(date: Date, locale: Locale): string {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const wholeDay = minutes === 0 || minutes === 24 * 60 - 1;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    ...(!wholeDay && { timeStyle: 'short' }),
  }).format(date);
}

export function toDetailItem(task: TaskDetail, locale: Locale): BoardTaskItem {
  const m = getMessages(locale);
  return {
    id: task.id,
    listId: task.listId ?? '',
    title: task.title.trim() || m.connectedUntitledTask,
    description: readableDescription(task.description),
    priority: task.priority,
    startDateLabel: task.startDate && dateLabel(task.startDate, locale),
    endDateLabel: task.endDate && dateLabel(task.endDate, locale),
    completed: task.completed,
    assignees: task.assignees.map(({ id, name, avatarUrl }) => ({
      id,
      name: name || m.taskUnnamedPerson,
      avatarUrl,
    })),
    labels: task.labels.map(({ id, name, color }) => ({
      id,
      name,
      tone: isHue(color) ? color : 'gray',
    })),
  };
}

const nothing = () => {};

/** One task to read. Its form changes it. */
export function TaskDetailPage({
  detail,
  locale,
  refreshing,
  onRefresh,
  onEdit,
  onClose,
}: {
  readonly detail: TaskDetailController;
  readonly locale: Locale;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onEdit: () => void;
  readonly onClose: () => void;
}) {
  const m = getMessages(locale);
  const { load, failure, task } = useSyncExternalStore(
    detail.subscribe,
    detail.getSnapshot
  );
  useEffect(() => {
    const step = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => step.remove();
  }, [onClose]);

  const reason = failure ? taskReason(failure, locale) : undefined;
  return (
    <TaskDetailScreen
      status={
        failure === 'forbidden'
          ? 'no-permission'
          : task
            ? 'ready'
            : load === 'loading'
              ? 'loading'
              : 'error'
      }
      offline={failure === 'offline'}
      errorBanner={task && failure !== 'offline' ? reason : null}
      errorTitle={m.taskLoadFailed}
      errorDescription={reason}
      locale={locale}
      task={task && toDetailItem(task, locale)}
      boardName={task?.boardName ?? undefined}
      lists={
        task?.listId
          ? [
              {
                id: task.listId,
                name: task.listName ?? m.taskBoardDetailUntitledList,
              },
            ]
          : []
      }
      editsInForm
      // The form takes open tasks only.
      onEdit={task && !task.completed ? onEdit : undefined}
      onChangeTitle={nothing}
      onChangeDescription={nothing}
      onChangeList={nothing}
      onChangePriority={nothing}
      onPressStartDate={nothing}
      onPressEndDate={nothing}
      onBack={onClose}
      refreshing={refreshing}
      onRefresh={onRefresh}
      onRetry={() => void detail.load()}
    />
  );
}
