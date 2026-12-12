import { createFileRoute } from '@tanstack/react-router';
import { useMemo } from 'react';
import { AppProviders } from '../runtime/app-providers';
import {
  type LoadStamp,
  stampPageLoad,
  useAppliedNavigationShell,
} from '../runtime/navigation-shell-decision';
import { loadTasksPage } from '../runtime/page-loader';
import {
  skipTaskBoardEntrypointPreload,
  tasksPageHref,
} from '../runtime/page-path';
import { PageView } from '../runtime/page-view';
import {
  PageTransition,
  TasksPageLoading,
  useRetainedShellPending,
} from '../runtime/page-transition';

// Pin the browser clock for SSR data even if the hydrated route later remounts.
const initialHydratedAt = typeof window === 'undefined' ? 0 : Date.now();
// The server-rendered load's place in this tab's load order.
const initialHydratedLoad: LoadStamp =
  typeof window === 'undefined'
    ? { order: 0, at: 0, wall: 0 }
    : stampPageLoad();

export const Route = createFileRoute('/$')({
  beforeLoad: skipTaskBoardEntrypointPreload,
  loader: async ({ location, preload }) => {
    const requestStartedAt = typeof window === 'undefined' ? null : Date.now();
    // Load order and elapsed time for the navigation shell decision, which
    // must not move with the wall clock; requestStartedAt stays the epoch
    // time page data is pinned to.
    const load = typeof window === 'undefined' ? null : stampPageLoad();
    return {
      path: location.pathname,
      model: await loadTasksPage({
        data: { path: tasksPageHref(location.href), preload },
      }),
      requestStartedAt,
      load,
    };
  },
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: TasksPageLoading,
  component: function TasksPage() {
    const loaded = Route.useLoaderData();
    const { path, requestStartedAt } = loaded;
    const snapshotAt = requestStartedAt ?? initialHydratedAt;
    const workspacePage =
      loaded.model.page.kind === 'workspace' ? loaded.model.page : null;
    // The server's decision is settled per actor and workspace in this tab:
    // an unsettled read keeps the last decision, and a flip waits for the
    // open task to close.
    const navigationShell = useAppliedNavigationShell(
      workspacePage
        ? `${loaded.model.actorId}:${workspacePage.shell.workspace.id}`
        : null,
      workspacePage?.shell.navigationShell ?? null,
      loaded.load ?? initialHydratedLoad
    );
    const model = useMemo(
      () =>
        workspacePage && workspacePage.shell.navigationShell !== navigationShell
          ? {
              ...loaded.model,
              page: {
                ...workspacePage,
                shell: { ...workspacePage.shell, navigationShell },
              },
            }
          : loaded.model,
      [loaded.model, workspacePage, navigationShell]
    );
    const retainShell = !!workspacePage && navigationShell;
    // With the navigation shell, the loaded workspace shell stays mounted
    // while the next page loads instead of the pending placeholder.
    useRetainedShellPending(Route.options, retainShell);
    return (
      <PageTransition loadedPath={path} shell={retainShell}>
        <AppProviders
          locale={model.locale}
          actorId={model.actorId}
          params={model.params}
        >
          <PageView model={model} snapshotAt={snapshotAt} />
        </AppProviders>
      </PageTransition>
    );
  },
});
