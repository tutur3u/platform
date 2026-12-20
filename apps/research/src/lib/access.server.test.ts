import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { staffActor, type LookupStandIns } from './testing/access-harness-fake';

const mocks = vi.hoisted(() => ({
  getSatelliteAppSessionUser: vi.fn(),
  getWorkspace: vi.fn(),
  getPermissions: vi.fn(),
  getFeatureFlag: vi.fn(),
  createAdminClient: vi.fn(),
  getCookie: vi.fn(),
  getRequest: vi.fn(),
  setCookie: vi.fn(),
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

// The access adapter's membership and flag queries are answered from the
// getWorkspace and getFeatureFlag stand-ins; other tables reach the test's
// own admin fake.
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async (...args: unknown[]) => {
    const { lookupAdminClient } = await import('./testing/access-harness-fake');
    const client = await mocks.createAdminClient(...args);
    return client ?? lookupAdminClient(mocks as unknown as LookupStandIns);
  },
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
  createServerFn: () => {
    let validator: { parse: (value: unknown) => unknown } | null = null;
    const builder = {
      validator(schema: { parse: (value: unknown) => unknown }) {
        validator = schema;
        return builder;
      },
      handler<TResult>(fn: (ctx: { data: unknown }) => Promise<TResult>) {
        return async (arg?: { data?: unknown }) => {
          const data = validator ? validator.parse(arg?.data) : arg?.data;
          return fn({ data });
        };
      },
    };
    return builder;
  },
}));

import { readResearchAccess } from './access.server';
import { LAST_WORKSPACE_COOKIE } from './landing';
import {
  loadProject,
  loadProjectHome,
  loadProjectSettings,
  loadWorkspaceProjects,
  SIGNED_OUT,
} from './server-fns';

const MEMBER_USER = staffActor('user-member-1', 'member@tuturuuu.com');
const OUTSIDER_USER = staffActor('user-outsider-2', 'outsider@tuturuuu.com');

type ServerFnInput = { data: { wsId: string; projectId: string } };
type WorkspaceFnInput = { data: { wsId: string } };

const callLoadWorkspaceProjects = loadWorkspaceProjects as unknown as (
  input: WorkspaceFnInput
) => Promise<unknown>;
const callLoadProject = loadProject as unknown as (
  input: ServerFnInput
) => Promise<unknown>;
const callLoadProjectHome = loadProjectHome as unknown as (
  input: ServerFnInput
) => Promise<unknown>;
const callLoadProjectSettings = loadProjectSettings as unknown as (
  input: ServerFnInput
) => Promise<unknown>;

const GATED_SERVER_FNS = [
  {
    name: 'loadWorkspaceProjects',
    invoke: (wsId: string) => callLoadWorkspaceProjects({ data: { wsId } }),
  },
  {
    name: 'loadProject',
    invoke: (wsId: string) =>
      callLoadProject({ data: { wsId, projectId: 'lumen' } }),
  },
  {
    name: 'loadProjectHome',
    invoke: (wsId: string) =>
      callLoadProjectHome({ data: { wsId, projectId: 'lumen' } }),
  },
  {
    name: 'loadProjectSettings',
    invoke: (wsId: string) =>
      callLoadProjectSettings({ data: { wsId, projectId: 'lumen' } }),
  },
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPermissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: () => false,
  });
});

describe('readResearchAccess (server membership adapter)', () => {
  it.each(['membership', 'flag'])(
    'refuses a failed %s lookup',
    async (failure) => {
      mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
      mocks.getWorkspace.mockResolvedValue({
        id: ROOT_WORKSPACE_ID,
        joined: true,
      });
      mocks.getFeatureFlag.mockResolvedValue(true);
      const rejected =
        failure === 'membership' ? mocks.getWorkspace : mocks.getFeatureFlag;
      rejected.mockRejectedValueOnce(new Error('read failed'));
      const { access } = await readResearchAccess('internal');
      expect(access.kind).toBe('not-found');
      expect(rejected).toHaveBeenCalledOnce();
      if (failure === 'membership')
        expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
    }
  );

  it('rejects a membership row returned alongside an error', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getFeatureFlag.mockResolvedValue(true);
    const query = {
      select: () => query,
      eq: () => query,
      limit: vi.fn(async () => ({
        data: [{ id: ROOT_WORKSPACE_ID }],
        error: { code: '42501' },
      })),
    };
    mocks.createAdminClient.mockResolvedValueOnce({ from: () => query });
    const { access } = await readResearchAccess('internal');
    expect(query.limit).toHaveBeenCalledOnce();
    expect(access.kind).toBe('not-found');
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
  });

  it('refuses a failed Auth lookup before any privileged read', async () => {
    mocks.getSatelliteAppSessionUser.mockRejectedValueOnce(
      new Error('auth unavailable')
    );
    expect((await readResearchAccess('internal')).access.kind).toBe(
      'signed-out'
    );
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('allows a joined workspace member when research_app is enabled', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getWorkspace.mockResolvedValue({
      id: ROOT_WORKSPACE_ID,
      joined: true,
    });
    mocks.getFeatureFlag.mockResolvedValue(true);

    const result = await readResearchAccess('internal');

    expect(result).toEqual({
      access: {
        kind: 'allowed',
        userId: MEMBER_USER.id,
        workspaceId: ROOT_WORKSPACE_ID,
      },
      user: MEMBER_USER,
    });
    expect(mocks.getSatelliteAppSessionUser).toHaveBeenCalledWith('research');
    // 'internal' resolves to the root workspace id; only the actor id is sent.
    expect(mocks.getWorkspace).toHaveBeenCalledWith(ROOT_WORKSPACE_ID, {
      useAdmin: true,
      user: { id: MEMBER_USER.id },
    });
    expect(mocks.getFeatureFlag).toHaveBeenCalledWith(
      ROOT_WORKSPACE_ID,
      'research_app'
    );
  });

  it('denies a non-member (joined: false) without reading the feature flag', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(OUTSIDER_USER);
    mocks.getWorkspace.mockResolvedValue({
      id: ROOT_WORKSPACE_ID,
      joined: false,
    });
    mocks.getFeatureFlag.mockResolvedValue(true);

    const result = await readResearchAccess('internal');

    expect(result).toEqual({
      access: { kind: 'not-found' },
      user: OUTSIDER_USER,
    });
    // 'internal' resolves to the root workspace id; only the actor id is sent.
    expect(mocks.getWorkspace).toHaveBeenCalledWith(ROOT_WORKSPACE_ID, {
      useAdmin: true,
      user: { id: OUTSIDER_USER.id },
    });
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
  });

  it('denies a workspace record without joined: true', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(OUTSIDER_USER);
    mocks.getWorkspace.mockResolvedValue({ id: ROOT_WORKSPACE_ID });
    mocks.getFeatureFlag.mockResolvedValue(true);

    const result = await readResearchAccess('internal');

    expect(result).toEqual({
      access: { kind: 'not-found' },
      user: OUTSIDER_USER,
    });
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
  });

  it('denies when the workspace does not exist (null)', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getWorkspace.mockResolvedValue(null);
    mocks.getFeatureFlag.mockResolvedValue(true);

    const result = await readResearchAccess('missing-ws');

    expect(result).toEqual({
      access: { kind: 'not-found' },
      user: MEMBER_USER,
    });
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
  });

  it('denies a member when research_app is disabled', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getWorkspace.mockResolvedValue({
      id: ROOT_WORKSPACE_ID,
      joined: true,
    });
    mocks.getFeatureFlag.mockResolvedValue(false);

    const result = await readResearchAccess('internal');

    expect(result).toEqual({
      access: { kind: 'not-found' },
      user: MEMBER_USER,
    });
  });

  it('returns signed-out without querying workspaces or flags', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(null);

    const result = await readResearchAccess('internal');

    expect(result).toEqual({
      access: { kind: 'signed-out' },
      user: null,
    });
    expect(mocks.getWorkspace).not.toHaveBeenCalled();
    expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
  });

  it('threads an explicit knownUser into getWorkspace without re-reading session', async () => {
    mocks.getWorkspace.mockResolvedValue({
      id: ROOT_WORKSPACE_ID,
      joined: true,
    });
    mocks.getFeatureFlag.mockResolvedValue(true);

    const result = await readResearchAccess(
      'internal',
      MEMBER_USER as Parameters<typeof readResearchAccess>[1]
    );

    expect(result.access).toEqual({
      kind: 'allowed',
      userId: MEMBER_USER.id,
      workspaceId: ROOT_WORKSPACE_ID,
    });
    expect(mocks.getSatelliteAppSessionUser).not.toHaveBeenCalled();
    // 'internal' resolves to the root workspace id; only the actor id is sent.
    expect(mocks.getWorkspace).toHaveBeenCalledWith(ROOT_WORKSPACE_ID, {
      useAdmin: true,
      user: { id: MEMBER_USER.id },
    });
  });
});

describe('Research server functions (requireAccess wiring)', () => {
  it.each(GATED_SERVER_FNS)(
    'allows a joined member through $name and records the last workspace cookie',
    async ({ invoke }) => {
      mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
      mocks.getWorkspace.mockResolvedValue({
        id: ROOT_WORKSPACE_ID,
        joined: true,
      });
      mocks.getFeatureFlag.mockResolvedValue(true);

      const response = (await invoke('internal')) as { kind: string };

      expect(response.kind).toBe('ok');
      expect(mocks.notFound).not.toHaveBeenCalled();
      expect(mocks.setCookie).toHaveBeenCalledWith(
        LAST_WORKSPACE_COOKIE,
        ROOT_WORKSPACE_ID,
        expect.objectContaining({
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
        })
      );
    }
  );

  it.each(GATED_SERVER_FNS)(
    'denies an outsider (joined: false) calling $name with notFound',
    async ({ invoke }) => {
      mocks.getSatelliteAppSessionUser.mockResolvedValue(OUTSIDER_USER);
      mocks.getWorkspace.mockResolvedValue({
        id: ROOT_WORKSPACE_ID,
        joined: false,
      });
      mocks.getFeatureFlag.mockResolvedValue(true);

      await expect(invoke('internal')).rejects.toThrow('NOT_FOUND');
      expect(mocks.notFound).toHaveBeenCalledTimes(1);
      expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
      expect(mocks.setCookie).not.toHaveBeenCalled();
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    }
  );

  it.each(GATED_SERVER_FNS)(
    'denies a caller targeting a missing workspace in $name with notFound',
    async ({ invoke }) => {
      mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
      mocks.getWorkspace.mockResolvedValue(null);
      mocks.getFeatureFlag.mockResolvedValue(true);

      await expect(invoke('missing-ws')).rejects.toThrow('NOT_FOUND');
      expect(mocks.notFound).toHaveBeenCalledTimes(1);
      expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
      expect(mocks.setCookie).not.toHaveBeenCalled();
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    }
  );

  it.each(GATED_SERVER_FNS)(
    'denies a member when research_app is off in $name with notFound',
    async ({ invoke }) => {
      mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
      mocks.getWorkspace.mockResolvedValue({
        id: ROOT_WORKSPACE_ID,
        joined: true,
      });
      mocks.getFeatureFlag.mockResolvedValue(false);

      await expect(invoke('internal')).rejects.toThrow('NOT_FOUND');
      expect(mocks.notFound).toHaveBeenCalledTimes(1);
      expect(mocks.setCookie).not.toHaveBeenCalled();
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    }
  );

  it.each(GATED_SERVER_FNS)(
    'returns SIGNED_OUT for an unauthenticated caller in $name without reading workspaces',
    async ({ invoke }) => {
      mocks.getSatelliteAppSessionUser.mockResolvedValue(null);

      await expect(invoke('internal')).resolves.toEqual(SIGNED_OUT);
      expect(mocks.getWorkspace).not.toHaveBeenCalled();
      expect(mocks.getFeatureFlag).not.toHaveBeenCalled();
      expect(mocks.setCookie).not.toHaveBeenCalled();
    }
  );
});
