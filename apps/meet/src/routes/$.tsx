import { createFileRoute } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { AppProviders } from '../runtime/app-providers';
import { pageHead } from '../runtime/page-head';
import { meetPageLoader } from '../runtime/page-loader-deps';
import { PageView } from '../runtime/page-view';
import { Pending } from '../runtime/router-shell';

export const Route = createFileRoute('/$')({
  // Every Meet page renders through this route, live calls included. Its
  // component ships with the route instead of a lazy chunk, so a deploy that
  // replaces chunk names cannot make the router reload a page mid-call. The
  // root route's error component is never split.
  codeSplitGroupings: [],
  loaderDeps: meetPageLoader.loaderDeps,
  shouldReload: meetPageLoader.shouldReload,
  loader: meetPageLoader.load,
  head: ({ loaderData }) => (loaderData ? pageHead(loaderData) : {}),
  component: function MeetPage(): ReactElement {
    const model = Route.useLoaderData();
    return (
      <AppProviders
        locale={model.locale}
        actorId={model.actorId}
        showVersionBadge={model.showVersionBadge}
        params={model.params}
      >
        <PageView model={model} />
      </AppProviders>
    );
  },
  pendingComponent: Pending,
});
