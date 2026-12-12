import { useRouterState } from '@tanstack/react-router';
import { TaskBoardLoadingState } from '@tuturuuu/tasks-ui/tu-do/shared/task-board-loading-state';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import { createContext, type ReactNode, useContext, useEffect } from 'react';
import {
  rendersInWorkspaceShell,
  tasksLoadingShape,
  tasksPathSegments,
} from '../components/route-loading/loading-shape';
import { TasksContentSkeleton } from '../components/route-loading/tasks-content-loading';
import { appPathname } from './page-path';

/**
 * Board routes: a board, and the boards and tasks entry points, which open the
 * last board. The saved board view loads with the board, so the placeholder
 * uses the default Kanban layout.
 */
const BOARD_PATH = /\/(?:boards(?:\/[^/]+)?|tasks)\/?$/;

/**
 * The app-relative path the router is opening while the loaded model still
 * belongs to another path, or `null` once they match. The workspace shell
 * reads it to swap only its content region for a skeleton.
 */
const PendingTasksPath = createContext<string | null>(null);

export function usePendingTasksPath() {
  return useContext(PendingTasksPath);
}

/** True while the loaded shell belongs to a workspace the router is leaving. */
const LeavingTasksWorkspace = createContext(false);

export function useLeavingTasksWorkspace() {
  return useContext(LeavingTasksWorkspace);
}

function loadingLabel(path: string) {
  return (path.startsWith('/vi/') ? vi : en).common.loading;
}

/**
 * The placeholder shown while the next page's model loads. It replaces the
 * whole workspace shell, so it fills the page without the shell's padding,
 * and takes the shape of the page being opened instead of a single band.
 */
export function TasksPageLoading() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const label = loadingLabel(path);

  return (
    <main aria-busy="true">
      <div aria-label={label} role="progressbar">
        {BOARD_PATH.test(path) ? (
          <TaskBoardLoadingState showHeader />
        ) : (
          <SkeletonList className="p-2" rows={6} withTrailing />
        )}
      </div>
    </main>
  );
}

/**
 * With the navigation shell, the full-page placeholder for a page without a
 * retained workspace shell (the first workspace page after a shared or
 * sign-in page). It renders outside the locale provider, so it reads the
 * label from the bundles.
 */
export function TasksShellPageLoading() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const label = loadingLabel(path);
  const { pathname } = appPathname(path);

  return (
    <main aria-busy="true">
      <LoadingRegion srLabel={label}>
        <TasksContentSkeleton
          root={false}
          shape={tasksLoadingShape(pathname)}
        />
      </LoadingRegion>
    </main>
  );
}

/**
 * The catch-all route shows `TasksPageLoading` at once while a page loads.
 * With `retainShell` (the navigation shell is on for the loaded workspace
 * page), the route offers no pending placeholder, so the router keeps the
 * loaded page mounted and `PageTransition` swaps only its content region.
 */
export function useRetainedShellPending(
  routeOptions: { pendingMs?: number },
  retainShell: boolean
) {
  useEffect(() => {
    routeOptions.pendingMs = retainShell ? Number.POSITIVE_INFINITY : 0;
  }, [retainShell, routeOptions]);
}

/** The workspace a path belongs to; a change remounts the workspace shell. */
export function workspaceSegment(path: string) {
  return tasksPathSegments(appPathname(path).pathname)[0];
}

/**
 * Pairs the loaded page model with the router location. While the router
 * opens another path, the loaded page content never shows. Without `shell`
 * the whole page is replaced by `TasksPageLoading`. With `shell` (the
 * navigation shell is on and the loaded model renders the workspace shell)
 * and a destination inside that shell, the shell stays mounted and its
 * content region shows the destination's skeleton; otherwise the whole page
 * is replaced. A shell that
 * still belongs to another workspace is inert until the destination loads, so
 * its links never act on the workspace being left; the shell also drops its
 * overlays and shortcuts (`useLeavingTasksWorkspace`), and the loading status
 * is announced outside the inert subtree.
 *
 * The loaded page keeps the same wrapper in both modes, so a change of mode
 * never remounts it. With the shell off the wrapper is neutral: providers
 * with no pending path, and a `display: contents` boundary with no inert or
 * busy state.
 */
export function PageTransition({
  loadedPath,
  shell = false,
  children,
}: {
  loadedPath: string;
  shell?: boolean;
  children: ReactNode;
}) {
  const requestedPath = useRouterState({
    select: (state) => state.location.pathname,
  });
  const pending = requestedPath !== loadedPath;
  if (!shell && pending) return <TasksPageLoading />;
  const destination = appPathname(requestedPath).pathname;
  if (shell && pending && !rendersInWorkspaceShell(destination)) {
    return <TasksShellPageLoading />;
  }
  const leavingWorkspace =
    shell &&
    pending &&
    workspaceSegment(loadedPath) !== workspaceSegment(requestedPath);
  return (
    <PendingTasksPath.Provider value={shell && pending ? destination : null}>
      <LeavingTasksWorkspace.Provider value={leavingWorkspace}>
        <div
          aria-busy={leavingWorkspace || undefined}
          className="contents"
          data-slot="tasks-shell-boundary"
          inert={leavingWorkspace}
        >
          {children}
        </div>
        {leavingWorkspace && (
          <span className="sr-only" role="status">
            {loadingLabel(requestedPath)}
          </span>
        )}
      </LeavingTasksWorkspace.Provider>
    </PendingTasksPath.Provider>
  );
}
