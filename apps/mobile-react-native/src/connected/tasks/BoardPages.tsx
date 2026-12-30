import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler } from 'react-native';
import { BoardDetailScreen } from '../../features/boards/BoardDetailScreen';
import { BoardListScreen } from '../../features/boards/BoardListScreen';
import type { BoardViewMode } from '../../features/boards/types';
import { getMessages, type Locale } from '../../l10n';
import type { BoardController } from '../../state/board-controller';
import type { BoardsController } from '../../state/boards-controller';
import { useReload } from '../shell/useReload';
import { boardProblem, taskReason } from '../taskMessages';
import { peopleAndLabels, toneOf } from './taskLook';

/** More take several requests, too many for every minute. */
const MANY_BOARDS = 200;

function useBack(onBack: () => void) {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    const step = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current();
      return true;
    });
    return () => step.remove();
  }, []);
}

/**
 * The boards of a workspace, and one of them. `cover` is what is open above
 * them; the search and the view are kept until it is closed.
 */
export function BoardPages({
  boards,
  locale,
  cover,
  onOpenTask,
  onClose,
}: {
  readonly boards: BoardsController;
  readonly locale: Locale;
  readonly cover: React.ReactElement | null;
  readonly onOpenTask: (id: string) => void;
  readonly onClose: () => void;
}) {
  const { open } = useSyncExternalStore(boards.subscribe, boards.getSnapshot);
  const [query, setQuery] = useState('');
  const [boardQuery, setBoardQuery] = useState('');
  const [mode, setMode] = useState<BoardViewMode>('kanban');
  useEffect(() => setBoardQuery(''), [open]);
  if (cover) return cover;
  return open ? (
    <BoardPage
      key={open.board.id}
      controller={open}
      locale={locale}
      query={boardQuery}
      onQuery={setBoardQuery}
      mode={mode}
      onMode={setMode}
      onOpenTask={onOpenTask}
      onBack={boards.closeBoard}
    />
  ) : (
    <BoardListPage
      boards={boards}
      locale={locale}
      query={query}
      onQuery={setQuery}
      onBack={onClose}
    />
  );
}

function BoardListPage({
  boards: controller,
  locale,
  query,
  onQuery,
  onBack,
}: {
  readonly boards: BoardsController;
  readonly locale: Locale;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onBack: () => void;
}) {
  const { load, failure, boards } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const { refreshing, refresh } = useReload(controller.load, {
    onlyOnReturn: (boards?.length ?? 0) > MANY_BOARDS,
  });
  useBack(onBack);
  const reason = failure ? taskReason(failure, locale) : undefined;
  return (
    <BoardListScreen
      status={
        failure === 'forbidden'
          ? 'no-permission'
          : boards
            ? 'ready'
            : load === 'failed'
              ? 'error'
              : 'loading'
      }
      offline={failure === 'offline'}
      errorBanner={boards && failure !== 'offline' ? reason : null}
      errorDescription={reason}
      locale={locale}
      boards={boards ?? []}
      searchQuery={query}
      onSearchQueryChange={onQuery}
      canManage={false}
      onOpenBoard={({ id }) => {
        const board = boards?.find((item) => item.id === id);
        if (board) controller.openBoard(board);
      }}
      onBack={onBack}
      onRetry={refresh}
      refreshing={refreshing}
      onRefresh={refresh}
    />
  );
}

function BoardPage({
  controller,
  locale,
  query,
  onQuery,
  mode,
  onMode,
  onOpenTask,
  onBack,
}: {
  readonly controller: BoardController;
  readonly locale: Locale;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly mode: BoardViewMode;
  readonly onMode: (mode: BoardViewMode) => void;
  readonly onOpenTask: (id: string) => void;
  readonly onBack: () => void;
}) {
  const m = getMessages(locale);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const { refreshing, refresh: reload } = useReload(controller.sync, {
    onlyOnReturn: controller.isLarge,
  });
  // The person asked for it, so what went wrong before is settled.
  const refresh = () => {
    controller.dismissProblem();
    reload();
  };
  const { load, failure, lists, tasks, problem, moving } = state;
  // Leaving would hide what came of a move.
  const back = () => {
    if (!moving) onBack();
  };
  useBack(back);

  const items = useMemo(() => {
    const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
    const done = new Set(
      lists
        ?.filter(({ status }) => status === 'done' || status === 'closed')
        .map(({ id }) => id)
    );
    return tasks.map((task) => ({
      id: task.id,
      listId: task.listId ?? '',
      title: task.title.trim() || m.connectedUntitledTask,
      priority: task.priority,
      endDateLabel: task.endDate && day.format(task.endDate),
      completed: done.has(task.listId ?? ''),
      ...peopleAndLabels(task, locale),
    }));
  }, [tasks, lists, locale, m]);

  const reason = failure ? taskReason(failure, locale) : undefined;
  return (
    <BoardDetailScreen
      status={
        failure === 'forbidden'
          ? 'no-permission'
          : lists
            ? 'ready'
            : load === 'failed'
              ? 'error'
              : 'loading'
      }
      offline={failure === 'offline'}
      errorBanner={
        problem
          ? boardProblem(problem, locale)
          : lists && failure !== 'offline'
            ? reason
            : null
      }
      errorDescription={reason}
      locale={locale}
      boardName={controller.board.name}
      lists={(lists ?? []).map(({ id, name, color, archived }) => ({
        id,
        name: name || m.taskBoardDetailUntitledList,
        tone: toneOf(color),
        archived,
      }))}
      tasks={items}
      viewMode={mode}
      onViewModeChange={onMode}
      searchQuery={query}
      onSearchQueryChange={onQuery}
      onOpenTask={({ id }) => onOpenTask(id)}
      onMoveTask={
        controller.board.viewOnly
          ? undefined
          : ({ id }, listId) => void controller.move(id, listId)
      }
      movingTaskId={moving}
      note={
        moving
          ? m.taskSavingWait
          : controller.personal
            ? m.taskOtherWorkspaces
            : null
      }
      hasMore={state.hasMore}
      onLoadMore={() => void controller.loadMore()}
      loadingMore={load === 'loading'}
      onBack={back}
      onRetry={refresh}
      refreshing={refreshing}
      onRefresh={refresh}
    />
  );
}
