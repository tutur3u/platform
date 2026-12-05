'use client';

import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { KanbanSkeleton } from '../boards/boardId/kanban/rendering/kanban-skeleton';
import {
  getServerTaskBoardSwitchTransition,
  getTaskBoardSwitchTransition,
  subscribeToTaskBoardSwitchTransition,
} from './board-switch-transition';
import type { ViewType } from './board-views';
import { TaskBoardHeaderSkeleton } from './task-board-loading-state';
import { useIsTaskPanelOpen, useTaskPanelSurface } from './task-panel-surface';
import { useTaskPanelWidthVariable } from './task-panel-width';

interface KanbanPresentationProps {
  boardId: string;
  children: ReactNode;
  currentView: ViewType;
  header: ReactNode;
  initialLayoutReady: boolean;
  renderServerSnapshot?: boolean;
}

const KANBAN_ENTRANCE_WINDOW_MS = 1900;
const subscribeToHydration = () => () => {};
const getHydrationSnapshot = () => false;
const getServerHydrationSnapshot = () => true;

type EntranceRun = {
  boardId: string;
  run: number;
};

export function KanbanPresentation({
  boardId,
  children,
  currentView,
  header,
  initialLayoutReady,
  renderServerSnapshot = false,
}: KanbanPresentationProps) {
  const [readyBoardId, setReadyBoardId] = useState<string | null>(null);
  const [entranceRun, setEntranceRun] = useState<EntranceRun | null>(null);
  const hydrating = useSyncExternalStore(
    subscribeToHydration,
    getHydrationSnapshot,
    getServerHydrationSnapshot
  );
  const paintedSnapshotOnServer = useRef(renderServerSnapshot && hydrating);
  const entranceRunRef = useRef(0);
  const handledSwitchSequenceRef = useRef(0);
  const boardSwitchTransition = useSyncExternalStore(
    subscribeToTaskBoardSwitchTransition,
    getTaskBoardSwitchTransition,
    getServerTaskBoardSwitchTransition
  );

  useLayoutEffect(() => {
    if (!initialLayoutReady) return;

    const isNewBoard = readyBoardId !== boardId;
    const isTargetedSwitch =
      boardSwitchTransition.boardId === boardId &&
      boardSwitchTransition.sequence > handledSwitchSequenceRef.current;
    if (!isNewBoard && !isTargetedSwitch) return;

    if (isNewBoard) setReadyBoardId(boardId);
    if (
      paintedSnapshotOnServer.current &&
      readyBoardId === null &&
      !isTargetedSwitch
    )
      return;
    if (isTargetedSwitch) {
      handledSwitchSequenceRef.current = boardSwitchTransition.sequence;
    }
    entranceRunRef.current += 1;
    setEntranceRun({ boardId, run: entranceRunRef.current });
  }, [boardId, boardSwitchTransition, initialLayoutReady, readyBoardId]);

  useEffect(() => {
    if (entranceRun?.boardId !== boardId) return;

    const timeout = window.setTimeout(
      () => setEntranceRun(null),
      KANBAN_ENTRANCE_WINDOW_MS
    );
    return () => window.clearTimeout(timeout);
  }, [boardId, entranceRun]);

  const ready = readyBoardId === boardId;
  // A server-authorized snapshot can be painted while the browser restores
  // its own layout. Restoration only controls the entrance animation.
  const showSkeleton =
    currentView === 'kanban' && !ready && !renderServerSnapshot;
  const entering = currentView === 'kanban' && entranceRun?.boardId === boardId;

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden"
      data-kanban-entrance={entering ? 'active' : undefined}
      data-kanban-layout-restored={
        currentView === 'kanban' ? String(ready) : undefined
      }
    >
      {showSkeleton ? (
        <TaskBoardHeaderSkeleton className="-mt-2" />
      ) : (
        <div key={boardId} data-kanban-board-header="true">
          {header}
        </div>
      )}
      <div
        key={`${boardId}-body`}
        className="min-h-0 flex-1 overflow-hidden"
        data-kanban-board-body
      >
        {showSkeleton ? <KanbanSkeleton root /> : children}
      </div>
    </div>
  );
}

/**
 * The board's outer frame. While mounted it asks task edits to open in the
 * right side panel, and it leaves room for that panel while it is open.
 */
export function BoardPanelFrame({
  children,
  panelSurface,
}: {
  children: ReactNode;
  panelSurface: boolean;
}) {
  useTaskPanelSurface(panelSurface);
  const panelOpen = useIsTaskPanelOpen() && panelSurface;
  useTaskPanelWidthVariable(panelSurface);
  return (
    <div
      className={cn(
        '-m-2 -mb-4 flex h-[calc(100dvh-var(--mobile-nav-height,calc(3.5rem+env(safe-area-inset-top,0px)))-0.25rem-var(--mobile-dock-clearance,0px))] flex-1 md:h-[calc(100vh-0.5rem)] flex-col transition-[padding] [transition-duration:var(--task-board-panel-transition,200ms)] md:-mx-4',
        panelOpen && 'sm:pr-[var(--task-panel-width,36rem)]'
      )}
    >
      {children}
    </div>
  );
}
