import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { useRouter as useNavigation } from '../next/navigation';
import { useEffect, useState } from 'react';
import { vi } from 'vitest';
import { createBridgePageRoute } from './page-route';

let visitId = 0;
async function mount(
  path = '/alpha/timer',
  workspace = 'alpha',
  nativeIndex = false,
  onMount?: () => void,
  resolveAccess?: () => Promise<string | undefined>
) {
  const visit = ++visitId;
  let refresh!: () => void;
  const frames: string[] = [];
  const state = {
    session: 'one',
    capability: 'first',
    access: 'member',
    workspace,
    value: 'draft',
    wait: Promise.resolve(),
  };
  function Shell({ label, value }: { label: string; value: string }) {
    // A provider may retain the first identity in local state.
    refresh = useNavigation().refresh;
    const [owner] = useState(label);
    useEffect(() => {
      onMount?.();
    }, [onMount]);
    frames.push(owner + '/' + value);
    return (
      <main>
        {owner}/{value}
        <input aria-label="draft" />
      </main>
    );
  }
  const root = createRootRoute({ component: Outlet });
  const load = vi.fn(async (_href: string) => {
    const { session, workspace, value, wait } = state;
    await wait;
    return {
      pattern: '/[wsId]/timer',
      scope: {
        session: visit + '/' + session,
        workspace,
        capability: state.capability,
        access: resolveAccess ? await resolveAccess() : state.access,
      },
      head: { meta: [{ title: value }], links: [] },
      html: {},
      body: {},
      content: <Shell label={session + '/' + workspace} value={value} />,
    };
  });
  const options = createBridgePageRoute({ load });
  const page = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...options,
  });
  const router = createRouter({
    routeTree: root.addChildren([
      page,
      nativeIndex
        ? createRoute({
            getParentRoute: () => root,
            path: '/',
            component: () => <b>native home</b>,
          })
        : createRoute({
            getParentRoute: () => root,
            path: '/',
            ...createBridgePageRoute({ load }),
          }),
      createRoute({
        getParentRoute: () => root,
        path: 'warm',
        loader: async () => 'public',
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText(
    nativeIndex ? 'native home' : 'one/' + workspace + '/draft'
  );
  frames.length = 0;
  return { router, frames, state, load, options, refresh };
}

export { mount };
