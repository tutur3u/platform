import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState, BackHandler, View } from 'react-native';
import type { AccountUser } from '../auth/auth-service';
import type { ApiFailure } from '../data/account-api';
import { MyTasksScreen } from '../features/tasks/MyTasksScreen';
import type { MyTaskSectionId, TaskPriority } from '../features/tasks/types';
import {
  type WorkspaceItem,
  WorkspaceSwitcherScreen,
} from '../features/workspace/WorkspaceSwitcherScreen';
import { getMessages, type Locale, type MessageKey } from '../l10n';
import {
  getWorkspacePickerLabel,
  isSystemWorkspace,
  type Workspace,
  workspaceInitials,
} from '../logic/workspace';
import type { LoadState, TasksController } from '../state/tasks-controller';
import { IconButton, type ScreenStatus, useTheme } from '../ui';
import { AccountScreen } from './AccountScreen';
import { KeptDataNotice } from './KeptDataNotice';
import { TaskFormPage } from './TaskFormPage';
import { taskProblem } from './taskMessages';
import { TaskNoticeBanner } from './TaskNoticeBanner';
import { toTaskItems } from './taskItems';

export interface HomeScreenProps {
  readonly user: AccountUser;
  readonly controller: TasksController;
  readonly keptData: boolean;
  readonly version: { readonly name: string; readonly build: string };
  readonly locale: Locale;
  readonly onSignOut: () => void;
}

const failureText: Record<ApiFailure, MessageKey> = {
  signInAgain: 'connectedSessionEnded',
  forbidden: 'connectedForbidden',
  rateLimited: 'connectedTooMany',
  unavailable: 'connectedUnavailable',
  offline: 'connectedOffline',
  malformed: 'connectedUnreadable',
};

function screenStatus(
  load: LoadState,
  failure: ApiFailure | null,
  hasContent: boolean
): ScreenStatus {
  if (failure === 'forbidden') return 'no-permission';
  if (hasContent) return 'ready';
  if (load === 'loading') return 'loading';
  return load === 'failed' ? 'error' : 'ready';
}

/** My Tasks of one workspace. */
export function HomeScreen({
  user,
  controller,
  keptData,
  version,
  locale,
  onSignOut,
}: HomeScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const [page, setPage] = useState<'tasks' | 'workspaces' | 'account'>('tasks');
  const [query, setQuery] = useState('');
  const [workspaceQuery, setWorkspaceQuery] = useState('');
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [boardId, setBoardId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<readonly MyTaskSectionId[]>([
    'completed',
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void controller.refresh();
    });
    return () => subscription.remove();
  }, [controller]);

  useEffect(() => {
    if (page === 'tasks') return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        setPage('tasks');
        return true;
      }
    );
    return () => subscription.remove();
  }, [page]);

  const { selected, tasks, loadedAt, pending } = state;
  const items = useMemo(
    () =>
      toTaskItems(tasks, locale, loadedAt ?? new Date()).map((item) =>
        pending.includes(item.id) ? { ...item, pending: true } : item
      ),
    [tasks, locale, loadedAt, pending]
  );
  const label = (workspace: Workspace) => {
    const name = getWorkspacePickerLabel(workspace);
    return name.kind === 'key' ? m[name.key] : name.text;
  };
  const failureLine = (failure: ApiFailure | null) =>
    failure ? m[failureText[failure]] : undefined;

  if (state.form) {
    return (
      <TaskFormPage
        form={state.form}
        locale={locale}
        onClose={controller.closeForm}
      />
    );
  }

  if (page === 'account') {
    return (
      <AccountScreen
        user={user}
        keptData={keptData}
        version={version}
        locale={locale}
        onBack={() => setPage('tasks')}
        onSignOut={onSignOut}
      />
    );
  }

  if (page === 'workspaces') {
    const failure = state.workspacesFailure;
    const known = state.workspaces.length > 0;
    return (
      <WorkspaceSwitcherScreen
        status={screenStatus(state.workspacesLoad, failure, known)}
        offline={failure === 'offline'}
        errorBanner={
          known && failure !== 'offline' ? failureLine(failure) : null
        }
        errorDescription={failureLine(failure)}
        locale={locale}
        workspaces={state.workspaces.map((workspace): WorkspaceItem => ({
          id: workspace.id,
          name: label(workspace),
          kind: isSystemWorkspace(workspace)
            ? 'system'
            : workspace.personal
              ? 'personal'
              : 'team',
          avatarUrl: workspace.avatarUrl,
          initials: workspaceInitials(label(workspace)),
        }))}
        currentWorkspaceId={selected?.id ?? null}
        searchQuery={workspaceQuery}
        onSearchQueryChange={setWorkspaceQuery}
        onSelectWorkspace={({ id }) => {
          const next = state.workspaces.find((item) => item.id === id);
          if (next && next.id !== selected?.id) {
            setQuery('');
            setPriority(null);
            setBoardId(null);
            void controller.select(next);
          }
          setPage('tasks');
        }}
        onBack={() => setPage('tasks')}
        onRetry={() => void controller.refresh()}
      />
    );
  }

  // Without a workspace there is nothing to read tasks for.
  const failure = selected ? state.tasksFailure : state.workspacesFailure;
  const load = selected ? state.tasksLoad : state.workspacesLoad;
  return (
    <MyTasksScreen
      status={screenStatus(load, failure, loadedAt !== null)}
      offline={failure === 'offline'}
      errorBanner={
        state.problem
          ? taskProblem(state.problem, locale)
          : loadedAt && failure !== 'offline'
            ? failureLine(failure)
            : null
      }
      errorDescription={failureLine(failure)}
      locale={locale}
      subtitle={selected ? label(selected) : undefined}
      headerRight={
        <>
          <IconButton
            testID="switchWorkspace"
            icon="business-outline"
            accessibilityLabel={m.connectedSwitchWorkspace}
            onPress={() => setPage('workspaces')}
          />
          <IconButton
            testID="openAccount"
            icon="person-circle-outline"
            accessibilityLabel={m.connectedAccount}
            onPress={() => setPage('account')}
          />
        </>
      }
      notice={
        keptData || state.notice ? (
          <View
            style={{
              paddingHorizontal: theme.mobile.gutter,
              paddingTop: theme.space['3'],
              gap: theme.space['3'],
            }}
          >
            {state.notice ? (
              <TaskNoticeBanner
                notice={state.notice}
                locale={locale}
                onDismiss={controller.dismissNotice}
              />
            ) : null}
            {keptData ? <KeptDataNotice locale={locale} /> : null}
          </View>
        ) : null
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
        if (task) controller.openForm(task);
      }}
      onCompleteTask={({ id }) => {
        const task = tasks.find((item) => item.id === id);
        if (task) void controller.toggleCompleted(task);
      }}
      onCreateTask={selected ? () => controller.openForm(null) : undefined}
      hasMoreCompleted={state.hasMoreCompleted}
      onLoadMoreCompleted={() => void controller.loadMoreCompleted()}
      onRetry={() => void controller.retry()}
    />
  );
}
