import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler } from 'react-native';
import type { TaskDetail } from '../../data/task-api';
import { TaskDetailScreen } from '../../features/boards/TaskDetailScreen';
import type { BoardTaskItem } from '../../features/boards/types';
import type { SubtaskDetail } from '../../features/tasks/subtasks';
import { getMessages, type Locale } from '../../l10n';
import { readableDescription } from '../../state/task-description';
import type { SubtasksState } from '../../state/subtasks-controller';
import type { TaskDetailController } from '../../state/task-detail-controller';
import { Dialog } from '../../ui';
import { useHoldSignIn } from '../shell/signInHold';
import { subtasksNotice, subtasksProblem, taskReason } from '../taskMessages';
import { Comments } from './Comments';
import { peopleAndLabels } from './taskLook';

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
    description: readableDescription(task.description, {
      image: m.documentsInsertImage,
      video: m.documentsInsertVideo,
      person: m.unnamedPerson,
    }),
    priority: task.priority,
    startDateLabel: task.startDate && dateLabel(task.startDate, locale),
    endDateLabel: task.endDate && dateLabel(task.endDate, locale),
    completed: task.completed,
    ...peopleAndLabels(task, locale),
  };
}

const nothing = () => {};

/** The subtasks as the screen takes them, once they were read. */
function toSubtasks(
  { subtasks, viewOnly }: TaskDetailController,
  { family, title, busy }: SubtasksState,
  task: TaskDetail
): SubtaskDetail | undefined {
  return (
    (family && {
      ...family,
      taskId: task.id,
      canEdit: () => !viewOnly,
      canDetach: false,
      onChange: async (change) => {
        if (change.action === 'complete') {
          await subtasks.complete(change.childId, change.completed);
        }
      },
      create: viewOnly
        ? undefined
        : {
            title,
            busy,
            onChangeTitle: subtasks.type,
            onSubmit: () => void subtasks.add(task),
          },
    }) ??
    undefined
  );
}

/** One task to read. Its form changes it. */
export function TaskDetailPage({
  detail,
  locale,
  refreshing,
  onRefresh,
  onEdit,
  onOpen,
  onClose,
}: {
  readonly detail: TaskDetailController;
  readonly locale: Locale;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onEdit: () => void;
  /** Opens the parent or a subtask. */
  readonly onOpen: (id: string) => void;
  readonly onClose: () => void;
}) {
  const m = getMessages(locale);
  const { load, failure, task } = useSyncExternalStore(
    detail.subscribe,
    detail.getSnapshot
  );
  const subtasks = useSyncExternalStore(
    detail.subtasks.subscribe,
    detail.subtasks.getSnapshot
  );
  useHoldSignIn(subtasks.title.trim() !== '');
  const [leaving, setLeaving] = useState(false);
  if (leaving && subtasks.busy) setLeaving(false);
  // Leaving would stop a change halfway, and hide what came of it.
  const leave = (go: () => void) => {
    if (!subtasks.busy && !detail.comments.busy) go();
  };
  const close = () => {
    if (detail.unsaved) setLeaving(true);
    else onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = () => leave(close);
  useEffect(() => {
    const step = BackHandler.addEventListener('hardwareBackPress', () => {
      closeRef.current();
      return true;
    });
    return () => step.remove();
  }, []);

  const reason = failure ? taskReason(failure, locale) : undefined;
  const problem = subtasksProblem(subtasks.problem, locale);
  return (
    <>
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
        errorBanner={problem ?? (task && failure !== 'offline' ? reason : null)}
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
        subtasks={task ? toSubtasks(detail, subtasks, task) : undefined}
        subtasksNotice={subtasksNotice(subtasks, locale, detail.subtasks.load)}
        onOpenRelatedTask={({ id }) => leave(() => onOpen(id))}
        comments={<Comments detail={detail} locale={locale} />}
        editsInForm
        // The form takes open tasks only.
        onEdit={
          task && !task.completed && !detail.viewOnly
            ? () => leave(onEdit)
            : undefined
        }
        onChangeTitle={nothing}
        onChangeDescription={nothing}
        onChangeList={nothing}
        onChangePriority={nothing}
        onPressStartDate={nothing}
        onPressEndDate={nothing}
        onBack={() => leave(close)}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onRetry={() => void detail.load()}
      />
      <Dialog
        testID="task-detail-discard-dialog"
        visible={leaving}
        title={m.taskDetailDiscardTitle}
        description={m.taskDetailDiscardDescription}
        confirmLabel={m.taskDetailDiscardAction}
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        onCancel={() => setLeaving(false)}
        onConfirm={onClose}
      />
    </>
  );
}
