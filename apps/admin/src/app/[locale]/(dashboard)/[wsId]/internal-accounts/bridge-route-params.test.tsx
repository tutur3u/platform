// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen } from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import { WorkspaceRouteParams } from '../workspace-route-params';

// Admin's Start build resolves `next/navigation` to the bridge shim; resolve
// it to the same module here so `useParams()` reads TanStack params merged
// with `BridgeParamsContext`, exactly as in production.
vi.mock('next/navigation', () =>
  vi.importActual('@tuturuuu/start-bridge/next/navigation')
);
// Only the network read the employee dialog issues on mount is stubbed.
vi.mock('@tuturuuu/internal-api/infrastructure', async (original) => ({
  ...(await original<typeof import('@tuturuuu/internal-api/infrastructure')>()),
  getEmployeeCreationAvailability: vi.fn(async () => ({ available: true })),
}));

import { AddressMigrationDialog } from './address-migration-dialog';
import { EmployeeCreationDialog } from './employee-creation-dialog';

const ACTOR = 'u-root';
const WS = 'internal';
const migrationTrigger = en['internal-accounts'].address_migration.open;
const creationTrigger = en['internal-accounts'].creation.open;

interface Mount {
  actor?: string;
  params?: string;
  dialogActorId?: string;
  dialogWorkspaceId?: string;
}

function mount({
  actor = ACTOR,
  params = WS,
  dialogActorId = ACTOR,
  dialogWorkspaceId = WS,
  withActor = true,
  withParams = true,
}: Mount & { withActor?: boolean; withParams?: boolean } = {}) {
  const page = (
    <>
      <AddressMigrationDialog
        actorId={dialogActorId}
        workspaceId={dialogWorkspaceId}
      />
      <EmployeeCreationDialog onDirectoryRefresh={async () => undefined} />
      <span>page-ready</span>
    </>
  );
  let tree: ReactNode = page;
  if (withParams)
    tree = <WorkspaceRouteParams wsId={params}>{tree}</WorkspaceRouteParams>;
  if (withActor)
    tree = (
      <WorkspaceVisibilityProvider actorId={actor}>
        {tree}
      </WorkspaceVisibilityProvider>
    );
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const splat = createRoute({
    getParentRoute: () => rootRoute,
    path: '$',
    component: () => tree,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([splat]),
    basepath: '/admin',
    history: createMemoryHistory({
      initialEntries: ['/admin/internal/internal-accounts'],
    }),
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={en}>
        <RouterProvider router={router} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return screen.findByText('page-ready');
}

afterEach(cleanup);

describe('internal accounts dialogs under the Start bridge catch-all', () => {
  it('render their triggers with the actor and the workspace route params', async () => {
    await mount();
    expect(
      screen.getByRole('button', { name: migrationTrigger })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: creationTrigger })
    ).toBeInTheDocument();
  });

  it.each([
    ['no actor provider', { withActor: false }],
    ['an actor id mismatch', { dialogActorId: 'u-other' }],
    ['a workspace id mismatch', { dialogWorkspaceId: 'root' }],
    ['no params provider', { withParams: false }],
  ])('render no migration trigger with %s', async (_, options) => {
    await mount(options);
    expect(screen.queryByRole('button', { name: migrationTrigger })).toBeNull();
  });

  it.each([
    ['no actor provider', { withActor: false }],
    ['no params provider', { withParams: false }],
  ])('render no creation trigger with %s', async (_, options) => {
    await mount(options);
    expect(screen.queryByRole('button', { name: creationTrigger })).toBeNull();
  });
});

describe('workspace layout', () => {
  it('supplies the raw URL wsId to bridge route params', () => {
    const source = readFileSync(resolve(__dirname, '../layout.tsx'), 'utf8');
    expect(source).toMatch(
      /import \{ WorkspaceRouteParams \} from '\.\/workspace-route-params';/u
    );
    expect(source).toMatch(/<WorkspaceRouteParams wsId=\{wsId\}>/u);
  });
});
