import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  serverFnTag: Symbol.for('tuturuuu.research.test.hardeningServerFn'),
  getSatelliteAppSessionUser: vi.fn(),
  getWorkspace: vi.fn(),
  getPermissions: vi.fn(),
  getFeatureFlag: vi.fn(),
  createAdminClient: vi.fn(),
  getCookie: vi.fn(),
  getRequest: vi.fn(),
  setCookie: vi.fn(),
  createCsrfMiddleware: vi.fn((options: unknown) => ({
    __csrfMiddleware: true,
    options,
  })),
  createStart: vi.fn((factory: () => unknown) => ({
    __startInstance: true,
    config: factory(),
  })),
  notFound: vi.fn(() => {
    const error = new Error('NOT_FOUND');
    error.name = 'NotFoundError';
    return error;
  }),
  redirect: vi.fn((options: unknown) => ({ __redirect: options })),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: mocks.getWorkspace,
  getPermissions: mocks.getPermissions,
}));

vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.getFeatureFlag,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tanstack/react-router', () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
}));

vi.mock('@tanstack/react-start/server', () => ({
  getCookie: mocks.getCookie,
  getRequest: mocks.getRequest,
  setCookie: mocks.setCookie,
}));

vi.mock('@tanstack/react-start', () => ({
  createCsrfMiddleware: mocks.createCsrfMiddleware,
  createStart: mocks.createStart,
  createServerFn: () => {
    let validator: { parse: (value: unknown) => unknown } | null = null;
    const builder = {
      validator(schema: { parse: (value: unknown) => unknown }) {
        validator = schema;
        return builder;
      },
      handler<TResult>(fn: (ctx: { data: unknown }) => Promise<TResult>) {
        const callable = async (arg?: { data?: unknown }) => {
          const data = validator ? validator.parse(arg?.data) : arg?.data;
          return fn({ data });
        };
        return Object.assign(callable, { [mocks.serverFnTag]: true });
      },
    };
    return builder;
  },
}));

import { startInstance } from '../start';
import { listMemberWorkspaceIds } from './access.server';
import { emptySnapshot, stubResearchAdapter } from './adapter';
import { chooseLandingWorkspace, LANDING_CANDIDATE_LIMIT } from './landing';
import * as serverFns from './server-fns';

const MEMBER_USER = { id: 'user-member-1', email: 'member@example.com' };
const OUTSIDER_USER = { id: 'user-outsider-2', email: 'outsider@example.com' };

const WS_AUTHORIZED = '44444444-4444-4444-8444-444444444444';
const WS_OTHER = '55555555-5555-4555-8555-555555555555';
const UNTRUSTED_SLUG = 'untrusted-slug-input';

const RESEARCH_SRC_ROOT = join(import.meta.dirname, '..');
const ALLOWED_SERVER_FN_FILE = 'lib/server-fns.ts';
const LANDING_AND_LOCALE_ALLOWLIST = new Set([
  'loadLocale',
  'loadLandingWorkspace',
]);

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(fullPath));
    } else if (
      /\.(?:ts|tsx|js|mjs)$/u.test(entry.name) &&
      !/\.test\.(?:ts|tsx|js|mjs)$/u.test(entry.name) &&
      entry.name !== 'routeTree.gen.ts'
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

function getDataReadingServerFns() {
  return Object.entries(serverFns).filter(
    ([name, value]) =>
      !LANDING_AND_LOCALE_ALLOWLIST.has(name) &&
      typeof value === 'function' &&
      Boolean((value as unknown as Record<symbol, unknown>)[mocks.serverFnTag])
  ) as Array<
    [
      string,
      (arg: { data: { wsId: string; projectId: string } }) => Promise<unknown>,
    ]
  >;
}

function installFailingAdapterSpies() {
  const listSpy = vi
    .spyOn(stubResearchAdapter, 'listProjects')
    .mockImplementation(async () => {
      throw new Error('ADAPTER_LIST_PROJECTS_CALLED_ON_DENIED_ACCESS');
    });
  const snapSpy = vi
    .spyOn(stubResearchAdapter, 'getProjectSnapshot')
    .mockImplementation(async () => {
      throw new Error('ADAPTER_GET_SNAPSHOT_CALLED_ON_DENIED_ACCESS');
    });
  return { listSpy, snapSpy };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  mocks.getCookie.mockReturnValue(undefined);
  mocks.getPermissions.mockResolvedValue({
    containsPermission: () => false,
  });
});

describe('single server-function boundary source scan', () => {
  it('allows createServerFn only in apps/research/src/lib/server-fns.ts and forbids server route handlers elsewhere', () => {
    const files = walkSourceFiles(RESEARCH_SRC_ROOT);
    expect(files.length).toBeGreaterThan(10);

    const serverFnViolations: string[] = [];
    const routeHandlerViolations: string[] = [];

    for (const filePath of files) {
      const rel = relative(RESEARCH_SRC_ROOT, filePath).replaceAll('\\', '/');
      const content = readFileSync(filePath, 'utf8');

      if (
        /\bcreateServerFn\b/u.test(content) &&
        rel !== ALLOWED_SERVER_FN_FILE
      ) {
        serverFnViolations.push(rel);
      }
      if (
        /\bcreate(?:API|Server)FileRoute\b/u.test(content) ||
        /\bserver\s*:\s*\{[\s\S]{0,120}\bhandlers\s*:/u.test(content)
      ) {
        routeHandlerViolations.push(rel);
      }
    }

    expect(serverFnViolations).toEqual([]);
    expect(routeHandlerViolations).toEqual([]);
  });
});

describe('exhaustive denial, zero-adapter-call, authorized workspaceId and call order', () => {
  it('never invokes any adapter method for signed-out, outsider, or flag-off callers across every enumerated server fn', async () => {
    const fns = getDataReadingServerFns();
    expect(fns.length).toBeGreaterThanOrEqual(4);

    for (const [name, invoke] of fns) {
      // 1. Signed-out
      vi.clearAllMocks();
      vi.restoreAllMocks();
      const signedOutSpies = installFailingAdapterSpies();
      mocks.getSatelliteAppSessionUser.mockResolvedValue(null);

      await expect(
        invoke({ data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' } }),
        `${name} signed-out`
      ).resolves.toEqual(serverFns.SIGNED_OUT);
      expect(
        signedOutSpies.listSpy,
        `${name} listProjects`
      ).not.toHaveBeenCalled();
      expect(
        signedOutSpies.snapSpy,
        `${name} getProjectSnapshot`
      ).not.toHaveBeenCalled();
      expect(mocks.getWorkspace).not.toHaveBeenCalled();
      expect(mocks.setCookie).not.toHaveBeenCalled();

      // 2. Outsider (joined: false)
      vi.clearAllMocks();
      vi.restoreAllMocks();
      const outsiderSpies = installFailingAdapterSpies();
      mocks.getSatelliteAppSessionUser.mockResolvedValue(OUTSIDER_USER);
      mocks.getWorkspace.mockResolvedValue({
        id: WS_AUTHORIZED,
        joined: false,
      });
      mocks.getFeatureFlag.mockResolvedValue(true);

      await expect(
        invoke({ data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' } }),
        `${name} outsider`
      ).rejects.toThrow('NOT_FOUND');
      expect(
        outsiderSpies.listSpy,
        `${name} listProjects`
      ).not.toHaveBeenCalled();
      expect(
        outsiderSpies.snapSpy,
        `${name} getProjectSnapshot`
      ).not.toHaveBeenCalled();
      expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
      expect(mocks.setCookie).not.toHaveBeenCalled();

      // 3. Member with research_app OFF
      vi.clearAllMocks();
      vi.restoreAllMocks();
      const flagOffSpies = installFailingAdapterSpies();
      mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
      mocks.getWorkspace.mockResolvedValue({
        id: WS_AUTHORIZED,
        joined: true,
      });
      mocks.getFeatureFlag.mockResolvedValue(false);

      await expect(
        invoke({ data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' } }),
        `${name} flag-off`
      ).rejects.toThrow('NOT_FOUND');
      expect(
        flagOffSpies.listSpy,
        `${name} listProjects`
      ).not.toHaveBeenCalled();
      expect(
        flagOffSpies.snapSpy,
        `${name} getProjectSnapshot`
      ).not.toHaveBeenCalled();
      expect(mocks.setCookie).not.toHaveBeenCalled();
    }
  });

  it('verifies access before any adapter read and passes only the authorized workspaceId on every enumerated server fn', async () => {
    const fns = getDataReadingServerFns();
    expect(fns.length).toBeGreaterThanOrEqual(4);

    for (const [name, invoke] of fns) {
      vi.clearAllMocks();
      vi.restoreAllMocks();
      const callOrder: string[] = [];
      const adapterWsIds: string[] = [];

      mocks.getSatelliteAppSessionUser.mockImplementation(async () => {
        callOrder.push('auth');
        return MEMBER_USER;
      });
      mocks.getWorkspace.mockImplementation(async () => {
        callOrder.push('workspace');
        return { id: WS_AUTHORIZED, joined: true };
      });
      mocks.getFeatureFlag.mockImplementation(async () => {
        callOrder.push('flag');
        return true;
      });
      mocks.getPermissions.mockImplementation(
        async ({ wsId }: { wsId: string }) => {
          callOrder.push(`permissions:${wsId}`);
          return { containsPermission: () => false };
        }
      );

      const origList = stubResearchAdapter.listProjects;
      const origSnap = stubResearchAdapter.getProjectSnapshot;
      vi.spyOn(stubResearchAdapter, 'listProjects').mockImplementation(
        async (wsId) => {
          callOrder.push('adapter');
          adapterWsIds.push(wsId);
          return origList(wsId);
        }
      );
      vi.spyOn(stubResearchAdapter, 'getProjectSnapshot').mockImplementation(
        async (wsId, projectId) => {
          callOrder.push('adapter');
          adapterWsIds.push(wsId);
          return origSnap(wsId, projectId);
        }
      );

      const response = (await invoke({
        data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' },
      })) as { kind: string };

      expect(response.kind, `${name} allowed response`).toBe('ok');
      expect(adapterWsIds.length, `${name} adapter invoked`).toBeGreaterThan(0);
      expect(adapterWsIds, `${name} authorized wsId`).toEqual(
        adapterWsIds.map(() => WS_AUTHORIZED)
      );
      expect(adapterWsIds).not.toContain(UNTRUSTED_SLUG);

      const authIdx = callOrder.indexOf('auth');
      const wsIdx = callOrder.indexOf('workspace');
      const flagIdx = callOrder.indexOf('flag');
      const adapterIdx = callOrder.indexOf('adapter');
      expect(authIdx, `${name} auth ran`).toBeGreaterThanOrEqual(0);
      expect(wsIdx, `${name} workspace after auth`).toBeGreaterThan(authIdx);
      expect(flagIdx, `${name} flag after workspace`).toBeGreaterThan(wsIdx);
      expect(adapterIdx, `${name} adapter after flag`).toBeGreaterThan(flagIdx);
    }
  });
});

describe('workspace-scoped project isolation and CSRF middleware wiring', () => {
  it('denies a project belonging to another workspace via a workspace-aware adapter', async () => {
    const projectsByWorkspace = new Map<string, Set<string>>([
      [WS_AUTHORIZED, new Set(['lumen'])],
      [WS_OTHER, new Set(['other-ws-project'])],
    ]);

    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getWorkspace.mockResolvedValue({ id: WS_AUTHORIZED, joined: true });
    mocks.getFeatureFlag.mockResolvedValue(true);

    vi.spyOn(stubResearchAdapter, 'getProjectSnapshot').mockImplementation(
      async (workspaceId, projectId) => {
        if (!projectsByWorkspace.get(workspaceId)?.has(projectId)) return null;
        return emptySnapshot({
          id: projectId,
          name: 'Lumen',
          description: null,
        });
      }
    );

    const projectFns = [
      serverFns.loadProject,
      serverFns.loadProjectHome,
      serverFns.loadProjectSettings,
    ] as unknown as Array<
      (arg: { data: { wsId: string; projectId: string } }) => Promise<unknown>
    >;

    for (const invoke of projectFns) {
      await expect(
        invoke({
          data: { wsId: UNTRUSTED_SLUG, projectId: 'other-ws-project' },
        })
      ).rejects.toThrow('NOT_FOUND');

      const ok = (await invoke({
        data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' },
      })) as { kind: string };
      expect(ok.kind).toBe('ok');
    }
  });

  it('registers CSRF request middleware filtered to serverFn handlers in start.ts', () => {
    const start = startInstance as unknown as {
      __startInstance: boolean;
      config: {
        requestMiddleware: Array<{
          __csrfMiddleware: boolean;
          options: { filter: (ctx: { handlerType: string }) => boolean };
        }>;
      };
    };

    expect(start.__startInstance).toBe(true);
    expect(start.config.requestMiddleware).toHaveLength(1);
    const [middleware] = start.config.requestMiddleware;
    expect(middleware?.__csrfMiddleware).toBe(true);
    expect(middleware?.options.filter({ handlerType: 'serverFn' })).toBe(true);
    expect(middleware?.options.filter({ handlerType: 'route' })).toBe(false);
  });
});

describe('landing, locale and membership-lookup boundary invariants', () => {
  it('returns SIGNED_OUT in loadLandingWorkspace when unauthenticated without touching DB or flags', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(null);
    const callLanding =
      serverFns.loadLandingWorkspace as unknown as () => Promise<unknown>;

    await expect(callLanding()).resolves.toEqual(serverFns.SIGNED_OUT);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.getWorkspace).not.toHaveBeenCalled();
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('queries workspace_members with exact LANDING_CANDIDATE_LIMIT and bounds chooseLandingWorkspace', async () => {
    const fromSpy = vi.fn();
    const limitSpy = vi.fn();
    const allIds = Array.from(
      { length: LANDING_CANDIDATE_LIMIT + 5 },
      (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`
    );

    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(async (n: number) => {
        limitSpy(n);
        return {
          data: allIds.slice(0, n).map((ws_id) => ({ ws_id })),
          error: null,
        };
      }),
    };
    mocks.createAdminClient.mockResolvedValue({
      from: (table: string) => {
        fromSpy(table);
        if (table !== 'workspace_members') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        return chain;
      },
    });

    const ids = await listMemberWorkspaceIds(MEMBER_USER.id);
    expect(fromSpy).toHaveBeenCalledWith('workspace_members');
    expect(limitSpy).toHaveBeenCalledWith(LANDING_CANDIDATE_LIMIT);
    expect(ids).toHaveLength(LANDING_CANDIDATE_LIMIT);

    const checked: string[] = [];
    await expect(
      chooseLandingWorkspace({
        lastUsed: null,
        memberWorkspaceIds: allIds,
        isAllowed: async (id) => {
          checked.push(id);
          return false;
        },
      })
    ).resolves.toBeNull();
    expect(checked).toHaveLength(LANDING_CANDIDATE_LIMIT);
  });

  it('fails closed and logs error code when membership lookup returns an error even alongside rows', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(async () => ({
        data: [{ ws_id: WS_AUTHORIZED }],
        error: { code: '42501', message: 'permission denied' },
      })),
    };
    mocks.createAdminClient.mockResolvedValue({
      from: vi.fn(() => chain),
    });

    await expect(listMemberWorkspaceIds(MEMBER_USER.id)).resolves.toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(
      'Research landing: membership lookup failed',
      '42501'
    );
  });

  it('keeps loadLocale completely free of auth, workspace, flag, DB, or adapter data reads', async () => {
    const { listSpy, snapSpy } = installFailingAdapterSpies();
    mocks.getRequest.mockReturnValue(
      new Request('https://tuturuuu.com/research', {
        headers: {
          cookie: 'NEXT_LOCALE=vi',
          'accept-language': 'en-US,en;q=0.9',
        },
      })
    );

    const callLoadLocale =
      serverFns.loadLocale as unknown as () => Promise<string>;
    await expect(callLoadLocale()).resolves.toBe('vi');

    expect(mocks.getSatelliteAppSessionUser).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.getWorkspace).not.toHaveBeenCalled();
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
    expect(mocks.getPermissions).not.toHaveBeenCalled();
    expect(mocks.setCookie).not.toHaveBeenCalled();
    expect(listSpy).not.toHaveBeenCalled();
    expect(snapSpy).not.toHaveBeenCalled();
  });
});
