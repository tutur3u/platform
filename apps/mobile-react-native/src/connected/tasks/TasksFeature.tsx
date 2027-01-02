import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { MyTasksScreen } from '../../features/tasks/MyTasksScreen';
import type { MyTaskSectionId, TaskPriority } from '../../features/tasks/types';
import { failureLine, screenStatus } from '../loadStatus';
import { UnsavedNoteNotice } from '../notes/UnsavedNoteNotice';
import type { FeatureProps } from '../shell/features';
import { useHoldSignIn } from '../shell/signInHold';
import { useReload } from '../shell/useReload';
import { Dialog, IconButton } from '../../ui';
import { getMessages } from '../../l10n';
import { TaskFormPage } from '../TaskFormPage';
import { toTaskItems } from '../taskItems';
import { taskProblem } from '../taskMessages';
import { BoardPages } from './BoardPages';
import { TaskDetailPage } from './TaskDetailPage';
import { TaskNotices, useAccountTasks } from './TasksContext';

/** My Tasks of one workspace. */
export function TasksFeature({ api, locale, onBack }: FeatureProps) {
  const { controller } = useAccountTasks();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const detail = state.details.at(-1);
  const { refreshing, refresh } = useReload(controller.syncTasks, {
    // An open board reads itself again.
    paused: state.form !== null || (state.boards !== null && !detail),
  });
  // Tasks below the page on the screen keep what was typed in them.
  const covered = state.form ? state.details : state.details.slice(0, -1);
  useHoldSignIn(covered.some(({ unsaved }) => unsaved));
  const [query, setQuery] = useState('');
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [boardId, setBoardId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<readonly MyTaskSectionId[]>([
    'completed',
  ]);

  const { tasks, loadedAt, pending, tasksFailure: failure } = state;
  const items = useMemo(
    () =>
      toTaskItems(tasks, locale, loadedAt ?? new Date()).map((item) =>
        pending.includes(item.id) ? { ...item, pending: true } : item
      ),
    [tasks, locale, loadedAt, pending]
  );

  let page: React.ReactElement | null = null;
  if (state.form) {
    page = (
      <TaskFormPage
        form={state.form}
        locale={locale}
        onClose={controller.closeForm}
      />
    );
  } else if (detail) {
    page = (
      <TaskDetailPage
        key={state.details.length}
        detail={detail}
        refreshing={refreshing}
        onRefresh={refresh}
        locale={locale}
        onEdit={() => controller.openForm(detail.ref)}
        onOpen={(id) =>
          controller.openTask({ id, workspaceId: detail.ref.workspaceId })
        }
        onClose={controller.closeTask}
      />
    );
  }
  if (state.boards) {
    return (
      <BoardPages
        boards={state.boards}
        locale={locale}
        cover={page}
        onOpenTask={(id) => controller.openTask({ id, workspaceId: null })}
        onClose={controller.closeBoards}
      />
    );
  }
  if (page) return page;

  const m = getMessages(locale);
  const offersMark = state.problem === 'noDoneList';

  return (
    <MyTasksScreen
      status={screenStatus(state.tasksLoad, failure, loadedAt !== null)}
      offline={failure === 'offline'}
      errorBanner={
        state.problem && !offersMark
          ? taskProblem(state.problem, locale)
          : loadedAt && failure !== 'offline'
            ? failureLine(failure, locale)
            : null
      }
      errorDescription={failureLine(failure, locale)}
      locale={locale}
      onBack={onBack}
      headerRight={
        <IconButton
          testID="my-tasks-boards"
          icon="albums-outline"
          accessibilityLabel={m.taskBoardsTitle}
          onPress={controller.openBoards}
        />
      }
      notice={
        <>
          <UnsavedNoteNotice
            userId={api.userId}
            workspaces={state.workspaces}
            locale={locale}
          />
          <TaskNotices notice={state.notice} locale={locale} />
          <Dialog
            testID="task-done-for-me"
            visible={offersMark}
            title={m.taskNoDoneList}
            description={m.taskDoneForMeBody}
            confirmLabel={m.taskDoneForMe}
            cancelLabel={m.commonCancel}
            confirmTestID="task-done-for-me-confirm"
            onCancel={controller.dismissProblem}
            onConfirm={() => void controller.markForMe()}
          />
        </>
      }
      tasks={items}
      searchQuery={query}
      onSearchQueryChange={setQuery}
      selectedPriority={priority}
      onSelectPriority={setPriority}
      selectedBoardId={boardId}
      onSelectBoardId={setBoardId}
      collapsedSections={collapsed}
      onToggleSection={(section) =>
        setCollapsed((old) =>
          old.includes(section)
            ? old.filter((item) => item !== section)
            : [...old, section]
        )
      }
      onOpenTask={({ id }) => {
        const task = tasks.find((item) => item.id === id);
        if (task) controller.openTask(task);
      }}
      onCompleteTask={({ id }) => {
        const task = tasks.find((item) => item.id === id);
        if (task) void controller.toggleCompleted(task);
      }}
      onCreateTask={() => controller.openForm(null)}
      hasMoreCompleted={state.hasMoreCompleted}
      onLoadMoreCompleted={() => void controller.loadMoreCompleted()}
      onRetry={() => void controller.retry()}
      refreshing={refreshing}
      onRefresh={refresh}
    />
  );
}
