'use client';

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { TaskFilters } from '../boards/boardId/task-filter';
import { resolveBoardViewConfig } from './board-config-storage';
import {
  DEFAULT_BOARD_FILTERS,
  type ListStatusFilter,
} from './board-header/board-filter-state';
import type { ViewType } from './board-views';

export function useBoardViewConfig({
  boardId,
  defaultView,
  enabledViews,
  hideEmptyTaskListsByDefault,
}: {
  boardId: string;
  defaultView?: ViewType;
  enabledViews: ViewType[] | null;
  hideEmptyTaskListsByDefault: boolean;
}) {
  const [currentView, setCurrentView] = useState<ViewType>('kanban');
  const [filters, setFilters] = useState<TaskFilters>(DEFAULT_BOARD_FILTERS);
  const [restoredFilters, setRestoredFilters] = useState<TaskFilters>();
  const [listStatusFilter, setListStatusFilter] =
    useState<ListStatusFilter>('all');
  const previousHideEmptyPreference = useRef(hideEmptyTaskListsByDefault);
  const getHideEmptyPreference = useEffectEvent(
    () => hideEmptyTaskListsByDefault
  );
  const viewIsEnabled = useCallback(
    (view: ViewType) => !enabledViews || enabledViews.includes(view),
    [enabledViews]
  );

  useLayoutEffect(() => {
    const hideEmpty = getHideEmptyPreference();
    previousHideEmptyPreference.current = hideEmpty;
    const initial = resolveBoardViewConfig({
      boardId,
      defaultView,
      enabledViews,
      hideEmptyTaskListsByDefault: hideEmpty,
      viewIsEnabled,
    });
    setCurrentView(initial.currentView);
    setFilters(initial.filters);
    setRestoredFilters(initial.filters);
    setListStatusFilter(initial.listStatusFilter);
  }, [boardId, defaultView, enabledViews, viewIsEnabled]);

  useEffect(() => {
    const previous = previousHideEmptyPreference.current;
    previousHideEmptyPreference.current = hideEmptyTaskListsByDefault;
    if (previous === hideEmptyTaskListsByDefault) return;

    setFilters(({ hideEmptyTaskLists: _hidden, ...rest }) =>
      hideEmptyTaskListsByDefault ? { ...rest, hideEmptyTaskLists: true } : rest
    );
  }, [hideEmptyTaskListsByDefault]);

  const changeView = useCallback((nextView: ViewType) => {
    setCurrentView(nextView);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (!url.pathname.includes('/tasks/boards/')) return;

    if (nextView === 'kanban') url.searchParams.delete('view');
    else url.searchParams.set('view', nextView);
    window.history.replaceState(window.history.state, '', url);
  }, []);

  return {
    currentView,
    filters,
    listStatusFilter,
    restoredFilters,
    changeView,
    setFilters,
    setListStatusFilter,
    viewIsEnabled,
  };
}
