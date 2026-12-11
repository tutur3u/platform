import { useRouterState } from '@tanstack/react-router';
import { LoadingRegion } from '@tuturuuu/ui/skeleton';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import { createContext, type ReactNode, useContext } from 'react';
import {
  rendersInWorkspaceShell,
  tasksLoadingShape,
} from '../components/route-loading/loading-shape';
import { TasksContentSkeleton } from '../components/route-loading/tasks-content-loading';
import { appPathname } from './page-path';

/**
 * The app-relative path the router is opening while the loaded model still
 * belongs to another path, or `null` once they match. The workspace shell
 * reads it to swap only its content region for a skeleton.
 */
const PendingTasksPath = createContext<string | null>(null);

export function usePendingTasksPath() {
  return useContext(PendingTasksPath);
}

/**
 * The full-page placeholder for a page without a retained workspace shell
 * (the first workspace page after a shared or sign-in page). It renders
 * outside the locale provider, so it reads the label from the bundles.
 */
export function TasksPageLoading() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const label = (path.startsWith('/vi/') ? vi : en).common.loading;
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
 * Pairs the loaded page model with the router location. While the router
 * opens another path, the loaded page content never shows: with `shell` (the
 * loaded model renders the workspace shell) and a destination inside that
 * shell, the shell stays mounted and its content region shows the
 * destination's skeleton; otherwise the whole page is replaced.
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
  const destination = appPathname(requestedPath).pathname;
  if (pending && !(shell && rendersInWorkspaceShell(destination))) {
    return <TasksPageLoading />;
  }
  return (
    <PendingTasksPath.Provider value={pending ? destination : null}>
      {children}
    </PendingTasksPath.Provider>
  );
}
