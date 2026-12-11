import { createFileRoute } from '@tanstack/react-router';
import { AppProviders } from '../runtime/app-providers';
import { loadTasksPage } from '../runtime/page-loader';
import {
  skipTaskBoardEntrypointPreload,
  tasksPageHref,
} from '../runtime/page-path';
import { PageView } from '../runtime/page-view';
import { PageTransition } from '../runtime/page-transition';

// Pin the browser clock for SSR data even if the hydrated route later remounts.
const initialHydratedAt = typeof window === 'undefined' ? 0 : Date.now();

export const Route = createFileRoute('/$')({
  beforeLoad: skipTaskBoardEntrypointPreload,
  loader: async ({ location, preload }) => {
    const requestStartedAt = typeof window === 'undefined' ? null : Date.now();
    return {
      path: location.pathname,
      model: await loadTasksPage({
        data: { path: tasksPageHref(location.href), preload },
      }),
      requestStartedAt,
    };
  },
  // No pending component: the router keeps the loaded page mounted while the
  // next model loads, and `PageTransition` hides its content at once with the
  // full-page placeholder. With the navigation shell, the workspace shell
  // (sidebar and top bar) stays mounted and only its content region shows
  // the destination's skeleton.
  component: function TasksPage() {
    const { model, path, requestStartedAt } = Route.useLoaderData();
    return (
      <PageTransition
        loadedPath={path}
        shell={
          model.page.kind === 'workspace' && model.page.shell.navigationShell
        }
      >
        <AppProviders
          locale={model.locale}
          actorId={model.actorId}
          params={model.params}
        >
          <PageView
            model={model}
            snapshotAt={requestStartedAt ?? initialHydratedAt}
          />
        </AppProviders>
      </PageTransition>
    );
  },
});
