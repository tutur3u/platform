import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { MyTasksScreen } from '../../features/tasks/MyTasksScreen';
import type { MyTaskSectionId, TaskPriority } from '../../features/tasks/types';
import { failureLine, screenStatus } from '../loadStatus';
import { UnsavedNoteNotice } from '../notes/UnsavedNoteNotice';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
import { TaskFormPage } from '../TaskFormPage';
import { toTaskItems } from '../taskItems';
import { taskProblem } from '../taskMessages';
import { TaskDetailPage } from './TaskDetailPage';
import { TaskNotices, useAccountTasks } from './TasksContext';

/** My Tasks of one workspace. */
export function TasksFeature({ api, locale, onBack }: FeatureProps) {
  const { controller } = useAccountTasks();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const { refreshing, refresh } = useReload(controller.syncTasks, {
    paused: state.form !== null,
  });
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

  if (state.form) {
    return (
      <TaskFormPage
        form={state.form}
        locale={locale}
        onClose={controller.closeForm}
      />
    );
  }

  const detail = state.details.at(-1);
  if (detail) {
    return (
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

  return (
    <MyTasksScreen
      status={screenStatus(state.tasksLoad, failure, loadedAt !== null)}
      offline={failure === 'offline'}
      errorBanner={
        state.problem
          ? taskProblem(state.problem, locale)
          : loadedAt && failure !== 'offline'
            ? failureLine(failure, locale)
            : null
      }
      errorDescription={failureLine(failure, locale)}
      locale={locale}
      onBack={onBack}
      notice={
        <>
          <UnsavedNoteNotice
            userId={api.userId}
            workspaces={state.workspaces}
            locale={locale}
          />
          <TaskNotices notice={state.notice} locale={locale} />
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
