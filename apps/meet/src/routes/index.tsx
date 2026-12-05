import { createFileRoute } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { AppProviders } from '../runtime/app-providers';
import { pageHead } from '../runtime/page-head';
import { meetPageLoader } from '../runtime/page-loader-deps';
import { PageView } from '../runtime/page-view';
import { Pending } from '../runtime/router-shell';

export const Route = createFileRoute('/')({
  // Ships with the route, not a lazy chunk; see the `/$` route.
  codeSplitGroupings: [],
  loaderDeps: meetPageLoader.loaderDeps,
  shouldReload: meetPageLoader.shouldReload,
  loader: meetPageLoader.load,
  head: ({ loaderData }) => (loaderData ? pageHead(loaderData) : {}),
  component: function IndexPage(): ReactElement {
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
