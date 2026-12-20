import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Route loaders are called directly with the same world as the server
// function matrix: real access adapter and membership read, replaced
// transport, session, flag and admin client.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: ({ method }: { method: string }) => {
    let schema: { parse: (value: unknown) => unknown } | undefined;
    const builder = {
      validator(next: typeof schema) {
        schema = next;
        return builder;
      },
      handler(run: (input: { data: unknown }) => unknown) {
        return Object.assign(
          async (input?: { data?: unknown }) =>
            run({ data: schema ? schema.parse(input?.data) : undefined }),
          { method }
        );
      },
    };
    return builder;
  },
}));
vi.mock('@tanstack/react-start/server', async () => {
  const { readCookie, world } =
    await import('../lib/testing/access-harness-fake');
  return {
    getRequest: () => world.request,
    getCookie: (name: string) => readCookie(name),
    setCookie: (name: string, value: string, options: object) =>
      world.setCookies.push({ name, value, options: { ...options } }),
  };
});
vi.mock('@tuturuuu/satellite/auth', async () => {
  const { world } = await import('../lib/testing/access-harness-fake');
  return { getSatelliteAppSessionUser: async () => world.actor };
});
vi.mock('@tuturuuu/utils/feature-flags/core', async () => {
  const { readFlag } = await import('../lib/testing/access-harness-fake');
  return { getFeatureFlag: readFlag };
});
vi.mock('@tuturuuu/supabase/next/server', async (importOriginal) => {
  const { fakeAdminClient } =
    await import('../lib/testing/access-harness-fake');
  return {
    ...(await importOriginal<object>()),
    createAdminClient: async () => fakeAdminClient(),
  };
});
vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => {
  const { fakePermissions } =
    await import('../lib/testing/access-harness-fake');
  return {
    ...(await importOriginal<object>()),
    getPermissions: async () => fakePermissions(),
  };
});

import { routeTree } from '../routeTree.gen';
import {
  expectNotFound,
  expectSafeSignIn,
  MEMBER,
  OUTSIDER,
  PROJECT_ID,
  redirectTarget,
  resetWorld,
  WORKSPACE,
  world,
} from '../lib/testing/access-harness-fake';

interface RouteNode {
  isRoot?: boolean;
  options: {
    id?: string;
    loader?: (context: unknown) => unknown;
    beforeLoad?: (context: unknown) => unknown;
  };
  children?: RouteNode[];
}

const PROJECT_LAYOUT = '/$locale/$wsId/$projectId';

/** Route ids whose own loader is gated by a workspace server function. */
const GATED_LOADERS: Record<string, (ws: string) => string> = {
  '/$locale/$wsId/': (ws) => `/research/en/${ws}`,
  [PROJECT_LAYOUT]: (ws) => `/research/en/${ws}/${PROJECT_ID}`,
  '/$locale/$wsId/$projectId/home': (ws) =>
    `/research/en/${ws}/${PROJECT_ID}/home`,
  '/$locale/$wsId/$projectId/settings': (ws) =>
    `/research/en/${ws}/${PROJECT_ID}/settings`,
};
/** Landing loaders: pick a workspace the actor may open. */
const LANDING_LOADERS: Record<string, string> = {
  '/': '/research',
  '/$locale/': '/research/en',
};
/** Pages without a loader, served only below the gated project layout. */
const PROJECT_PAGES = [
  '/$locale/$wsId/$projectId/',
  '/$locale/$wsId/$projectId/add',
  '/$locale/$wsId/$projectId/explore',
  '/$locale/$wsId/$projectId/quality',
  '/$locale/$wsId/$projectId/review',
  '/$locale/$wsId/$projectId/sessions',
];
/** Routes that read no workspace data, with the reason. */
const PUBLIC_ROUTES: Record<string, string> = {
  __root__: 'locale negotiation only',
  '/$locale': 'locale prefix redirect only',
};

/** Every route with its full id (file-route ids are parent-relative). */
function allRoutes(
  node: RouteNode,
  parents: string[] = []
): Array<{ id: string; route: RouteNode; ancestors: string[] }> {
  const parent = parents.at(-1);
  const id = node.isRoot
    ? '__root__'
    : `${parent && parent !== '__root__' ? parent : ''}${node.options.id}`;
  return [
    { id, route: node, ancestors: parents },
    ...(node.children ?? []).flatMap((child) =>
      allRoutes(child, [...parents, id])
    ),
  ];
}

const routes = allRoutes(routeTree as unknown as RouteNode);
const byId = new Map(routes.map((entry) => [entry.id, entry]));
const loaderContext = (wsId: string) => ({
  params: { locale: 'en', wsId, projectId: PROJECT_ID },
  context: { preferredLocale: 'en' },
  location: { pathname: '/', searchStr: '' },
});
const runLoader = (id: string, wsId: string) => async () =>
  byId.get(id)!.route.options.loader!(loaderContext(wsId));

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

beforeEach(resetWorld);

describe('route inventory', () => {
  it('classifies every route in the tree', () => {
    expect(routes.map(({ id }) => id).sort()).toEqual(
      [
        ...Object.keys(GATED_LOADERS),
        ...Object.keys(LANDING_LOADERS),
        ...PROJECT_PAGES,
        ...Object.keys(PUBLIC_ROUTES),
      ].sort()
    );
  });

  it('has a tree entry for every route file', () => {
    const root = new URL('.', import.meta.url).pathname;
    expect(routeFiles(root)).toHaveLength(routes.length);
  });

  it.each(PROJECT_PAGES)('%s sits below the gated project layout', (id) => {
    expect(byId.get(id)?.ancestors).toContain(PROJECT_LAYOUT);
    expect(byId.get(id)?.route.options.loader).toBeUndefined();
  });

  it('reads no session or workspace in the public routes', async () => {
    world.actor = null;
    const root = byId.get('__root__')!.route.options;
    await expect(root.beforeLoad!({})).resolves.toEqual({
      preferredLocale: 'en',
    });
    expect(root.loader!({ context: { preferredLocale: 'vi' } })).toBe('vi');
    expect(byId.get('/$locale')!.route.options.loader).toBeUndefined();
    expect(world.workspaceReads).toEqual([]);
    expect(world.flagReads).toEqual([]);
  });
});

describe.each(Object.keys(GATED_LOADERS))('route %s', (id) => {
  it('loads for a member of a workspace with research_app on', async () => {
    await expect(runLoader(id, WORKSPACE.handle)()).resolves.toBeDefined();
  });

  it('is not found when research_app is off', async () => {
    world.flags.set(WORKSPACE.id, false);
    await expectNotFound(runLoader(id, WORKSPACE.handle));
  });

  it('is not found for a non-member by id and by handle', async () => {
    world.actor = OUTSIDER;
    await expectNotFound(runLoader(id, WORKSPACE.id));
    await expectNotFound(runLoader(id, WORKSPACE.handle));
  });

  it('refuses non-staff root members', async () => {
    world.actor = { ...MEMBER, email: 'member@example.invalid' };
    await expectNotFound(runLoader(id, WORKSPACE.handle));
    expect(world.workspaceReads).toEqual([]);
    expect(world.flagReads).toEqual([]);
  });
  it('sends a signed-out visitor only to the safe sign-in path', async () => {
    world.actor = null;
    expectSafeSignIn(
      await redirectTarget(runLoader(id, WORKSPACE.handle)),
      GATED_LOADERS[id]!(WORKSPACE.handle)
    );
  });
});

describe.each(Object.keys(LANDING_LOADERS))('landing route %s', (id) => {
  it('opens the workspace with research_app on', async () => {
    const error = await runLoader(id, WORKSPACE.handle)().catch((e) => e);
    expect(error).toMatchObject({
      options: { to: '/$locale/$wsId', params: { wsId: WORKSPACE.handle } },
    });
  });

  it('is not found when research_app is off or for a non-member', async () => {
    world.flags.set(WORKSPACE.id, false);
    await expectNotFound(runLoader(id, WORKSPACE.handle));
    resetWorld();
    world.actor = OUTSIDER;
    await expectNotFound(runLoader(id, WORKSPACE.handle));
  });

  it('refuses non-staff root members', async () => {
    world.actor = { ...MEMBER, email: 'member@example.invalid' };
    await expectNotFound(runLoader(id, WORKSPACE.handle));
    expect(world.workspaceReads).toEqual([]);
    expect(world.flagReads).toEqual([]);
  });
  it('sends a signed-out visitor only to the safe sign-in path', async () => {
    world.actor = null;
    expectSafeSignIn(
      await redirectTarget(runLoader(id, WORKSPACE.handle)),
      LANDING_LOADERS[id]!
    );
  });
});

describe('locale prefix redirect', () => {
  const beforeLoad = (pathname: string, locale = pathname.split('/')[1]) =>
    redirectTarget(() =>
      byId.get('/$locale')!.route.options.beforeLoad!({
        params: { locale },
        context: { preferredLocale: 'vi' },
        location: { pathname, searchStr: '?tab=ideas' },
      })
    );

  it.each([
    ['/researchlab/lumen', '/research/vi/researchlab/lumen'],
    ['/research/researchlab/lumen', '/research/vi/researchlab/lumen'],
    ['/research/labs/lumen', '/research/vi/labs/lumen'],
    ['/labs/lumen/review', '/research/vi/labs/lumen/review'],
  ])('keeps %s whole under the mount', async (pathname, expected) => {
    const target = await beforeLoad(pathname);
    expect(target.origin).toBe('https://tuturuuu.com');
    expect(`${target.pathname}${target.search}`).toBe(`${expected}?tab=ideas`);
  });
});
