import { beforeEach, describe, expect, it, vi } from 'vitest';
import { staffActor, type LookupStandIns } from './testing/access-harness-fake';

const mocks = vi.hoisted(() => ({
  serverFnTag: Symbol.for('tuturuuu.research.test.serverFn'),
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
    return lookupAdminClient(
      mocks as unknown as LookupStandIns,
      await mocks.createAdminClient(...args)
    );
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

import { RESEARCH_BASE } from '../../cloudflare/routing';
import { listMemberWorkspaceIds, readCanManageSettings } from './access.server';
import { stubResearchAdapter } from './adapter';
import { LAST_WORKSPACE_COOKIE } from './landing';
import * as serverFns from './server-fns';

const MEMBER_USER = staffActor('user-member-1', 'member@tuturuuu.com');
const OTHER_USER = staffActor('user-other-2', 'other@tuturuuu.com');

const WS_OTHER = '11111111-1111-4111-8111-111111111111';
const WS_OFF = '22222222-2222-4222-8222-222222222222';
const WS_ON = '00000000-0000-0000-0000-000000000000';
const WS_AUTHORIZED = '00000000-0000-0000-0000-000000000000';

type MembershipRow = {
  ws_id: string;
  user_id: string;
  type?: 'MEMBER' | 'GUEST';
};

function mockMembershipTable(rows: MembershipRow[]) {
  const eqSpy = vi.fn();
  const buildChain = () => {
    let filtered = rows.map((row) => ({ type: 'MEMBER', ...row }));
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn((col: keyof MembershipRow, value: string) => {
        eqSpy(col, value);
        filtered = filtered.filter((row) => row[col] === value);
        return chain;
      }),
      order: vi.fn(() => chain),
      limit: vi.fn(async (n: number) => ({
        data: filtered.slice(0, n).map(({ ws_id }) => ({ ws_id })),
        error: null,
      })),
    };
    return chain;
  };
  mocks.createAdminClient.mockResolvedValue({
    from: vi.fn(() => buildChain()),
  });
  return { eqSpy };
}

const callLoadLandingWorkspace =
  serverFns.loadLandingWorkspace as unknown as () => Promise<unknown>;
const callLoadWorkspaceProjects =
  serverFns.loadWorkspaceProjects as unknown as (input: {
    data: { wsId: string };
  }) => Promise<unknown>;
const callLoadProject = serverFns.loadProject as unknown as (input: {
  data: { wsId: string; projectId: string };
}) => Promise<unknown>;
const callLoadProjectHome = serverFns.loadProjectHome as unknown as (input: {
  data: { wsId: string; projectId: string };
}) => Promise<unknown>;
const callLoadProjectSettings =
  serverFns.loadProjectSettings as unknown as (input: {
    data: { wsId: string; projectId: string };
  }) => Promise<unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  mocks.getCookie.mockReturnValue(undefined);
  mocks.getPermissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: () => false,
  });
});

describe('loadLandingWorkspace & listMemberWorkspaceIds', () => {
  it('filters workspace_members by user_id and skips Research-disabled workspaces', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    const { eqSpy } = mockMembershipTable([
      { ws_id: WS_OTHER, user_id: OTHER_USER.id },
      { ws_id: WS_OFF, user_id: MEMBER_USER.id },
      { ws_id: WS_ON, user_id: MEMBER_USER.id },
    ]);
    mocks.getWorkspace.mockImplementation(async (wsId: string) => ({
      id: wsId,
      joined: wsId !== WS_OTHER,
    }));
    mocks.getFeatureFlag.mockImplementation(
      async (wsId: string) => wsId === WS_ON || wsId === WS_OTHER
    );

    const result = await callLoadLandingWorkspace();

    expect(result).toEqual({ kind: 'ok', wsId: 'internal' });
    expect(eqSpy).toHaveBeenCalledWith('user_id', MEMBER_USER.id);
    expect(mocks.getFeatureFlag).not.toHaveBeenCalledWith(
      WS_OFF,
      'research_app'
    );
    expect(mocks.getFeatureFlag).toHaveBeenCalledWith(WS_ON, 'research_app');
  });

  it('throws notFound when no member workspace has research_app enabled', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mockMembershipTable([{ ws_id: WS_OFF, user_id: MEMBER_USER.id }]);
    mocks.getWorkspace.mockResolvedValue({ id: WS_OFF, joined: true });
    mocks.getFeatureFlag.mockResolvedValue(false);

    await expect(callLoadLandingWorkspace()).rejects.toThrow('NOT_FOUND');
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
  });

  it('never selects a lastUsed cookie pointing at a non-member workspace', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getCookie.mockReturnValue(WS_OTHER);
    mockMembershipTable([{ ws_id: WS_ON, user_id: MEMBER_USER.id }]);
    mocks.getWorkspace.mockImplementation(async (wsId: string) => ({
      id: wsId,
      joined: wsId === WS_ON,
    }));
    mocks.getFeatureFlag.mockResolvedValue(true);

    const result = await callLoadLandingWorkspace();

    expect(result).toEqual({ kind: 'ok', wsId: 'internal' });
  });

  it('never selects a lastUsed cookie pointing at a Research-off workspace', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getCookie.mockReturnValue(WS_OFF);
    mockMembershipTable([
      { ws_id: WS_OFF, user_id: MEMBER_USER.id },
      { ws_id: WS_ON, user_id: MEMBER_USER.id },
    ]);
    mocks.getWorkspace.mockImplementation(async (wsId: string) => ({
      id: wsId,
      joined: true,
    }));
    mocks.getFeatureFlag.mockImplementation(
      async (wsId: string) => wsId === WS_ON
    );

    const result = await callLoadLandingWorkspace();

    expect(result).toEqual({ kind: 'ok', wsId: 'internal' });
  });

  it('throws notFound when lastUsed cookie is disallowed and member has no enabled workspace', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getCookie.mockReturnValue(WS_OTHER);
    mockMembershipTable([{ ws_id: WS_OFF, user_id: MEMBER_USER.id }]);
    mocks.getWorkspace.mockImplementation(async (wsId: string) => ({
      id: wsId,
      joined: wsId === WS_OFF,
    }));
    mocks.getFeatureFlag.mockImplementation(
      async (wsId: string) => wsId === WS_OTHER
    );

    await expect(callLoadLandingWorkspace()).rejects.toThrow('NOT_FOUND');
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
  });

  it('listMemberWorkspaceIds returns only the requested actor workspaces', async () => {
    const { eqSpy } = mockMembershipTable([
      { ws_id: WS_OTHER, user_id: OTHER_USER.id },
      { ws_id: WS_ON, user_id: MEMBER_USER.id },
    ]);

    await expect(listMemberWorkspaceIds(MEMBER_USER)).resolves.toEqual([WS_ON]);
    expect(eqSpy).toHaveBeenCalledWith('user_id', MEMBER_USER.id);
  });
});

describe('authorized workspaceId propagation across all 5 sites', () => {
  const UNTRUSTED_SLUG = 'internal';

  beforeEach(() => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getWorkspace.mockResolvedValue({ id: WS_AUTHORIZED, joined: true });
    mocks.getFeatureFlag.mockResolvedValue(true);
  });

  it('passes access.workspaceId to stubResearchAdapter.listProjects (site :109)', async () => {
    const spy = vi.spyOn(stubResearchAdapter, 'listProjects');

    await callLoadWorkspaceProjects({ data: { wsId: UNTRUSTED_SLUG } });

    expect(spy).toHaveBeenCalledWith(WS_AUTHORIZED);
    expect(spy).not.toHaveBeenCalledWith(UNTRUSTED_SLUG);
  });

  it('passes access.workspaceId to stubResearchAdapter.getProjectSnapshot in loadProject (site :119)', async () => {
    const spy = vi.spyOn(stubResearchAdapter, 'getProjectSnapshot');

    await callLoadProject({
      data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' },
    });

    expect(spy).toHaveBeenCalledWith(WS_AUTHORIZED, 'lumen');
    expect(spy).not.toHaveBeenCalledWith(UNTRUSTED_SLUG, 'lumen');
  });

  it('passes access.workspaceId to stubResearchAdapter.getProjectSnapshot in loadProjectHome (site :136)', async () => {
    const spy = vi.spyOn(stubResearchAdapter, 'getProjectSnapshot');

    await callLoadProjectHome({
      data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' },
    });

    expect(spy).toHaveBeenCalledWith(WS_AUTHORIZED, 'lumen');
    expect(spy).not.toHaveBeenCalledWith(UNTRUSTED_SLUG, 'lumen');
  });

  it('passes access.workspaceId to getProjectSnapshot (site :153) and getPermissions (site :160) in loadProjectSettings', async () => {
    const snapshotSpy = vi.spyOn(stubResearchAdapter, 'getProjectSnapshot');

    await callLoadProjectSettings({
      data: { wsId: UNTRUSTED_SLUG, projectId: 'lumen' },
    });

    expect(snapshotSpy).toHaveBeenCalledWith(WS_AUTHORIZED, 'lumen');
    expect(snapshotSpy).not.toHaveBeenCalledWith(UNTRUSTED_SLUG, 'lumen');
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: MEMBER_USER,
      wsId: WS_AUTHORIZED,
    });
    expect(mocks.getPermissions).not.toHaveBeenCalledWith(
      expect.objectContaining({ wsId: UNTRUSTED_SLUG })
    );
  });
});

describe('loadProjectSettings canManage enforcement', () => {
  beforeEach(() => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getWorkspace.mockResolvedValue({ id: WS_AUTHORIZED, joined: true });
    mocks.getFeatureFlag.mockResolvedValue(true);
  });

  it('returns canManage: false for a plain member without admin/settings permission', async () => {
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => false,
    });

    const result = await callLoadProjectSettings({
      data: { wsId: 'internal', projectId: 'lumen' },
    });

    expect(result).toEqual({ kind: 'ok', canManage: false });
  });

  it('returns canManage: false when permission lookup fails or returns null', async () => {
    mocks.getPermissions.mockRejectedValue(new Error('db down'));

    await expect(
      readCanManageSettings(
        WS_AUTHORIZED,
        MEMBER_USER as Parameters<typeof readCanManageSettings>[1]
      )
    ).resolves.toBe(false);

    mocks.getPermissions.mockResolvedValue(null);
    await expect(
      callLoadProjectSettings({
        data: { wsId: 'internal', projectId: 'lumen' },
      })
    ).resolves.toEqual({ kind: 'ok', canManage: false });
  });

  it('returns canManage: true when the actor holds manage_workspace_settings or admin', async () => {
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: (perm: string) =>
        perm === 'manage_workspace_settings',
    });

    await expect(
      callLoadProjectSettings({
        data: { wsId: 'internal', projectId: 'lumen' },
      })
    ).resolves.toEqual({ kind: 'ok', canManage: true });

    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: (perm: string) => perm === 'admin',
    });

    await expect(
      callLoadProjectSettings({
        data: { wsId: 'internal', projectId: 'lumen' },
      })
    ).resolves.toEqual({ kind: 'ok', canManage: true });
  });
});

describe('exhaustive createServerFn export gate enumeration', () => {
  const LANDING_AND_LOCALE_ALLOWLIST = new Set([
    'loadLocale',
    'loadLandingWorkspace',
  ]);

  it('enumerates every exported createServerFn and fails if any data-reading fn skips requireAccess', async () => {
    const exportedServerFns = Object.entries(serverFns).filter(
      ([, value]) =>
        typeof value === 'function' &&
        Boolean(
          (value as unknown as Record<symbol, unknown>)[mocks.serverFnTag]
        )
    );

    const dataReadingFns = exportedServerFns.filter(
      ([name]) => !LANDING_AND_LOCALE_ALLOWLIST.has(name)
    );

    expect(dataReadingFns.length).toBeGreaterThanOrEqual(4);

    for (const [name, fn] of dataReadingFns) {
      vi.clearAllMocks();
      mocks.getSatelliteAppSessionUser.mockResolvedValue(OTHER_USER);
      mocks.getWorkspace.mockResolvedValue({
        id: WS_AUTHORIZED,
        joined: false,
      });
      mocks.getFeatureFlag.mockResolvedValue(true);

      const invoke = fn as unknown as (arg: {
        data: { wsId: string; projectId: string };
      }) => Promise<unknown>;

      await expect(
        invoke({ data: { wsId: 'internal', projectId: 'lumen' } }),
        `exported server fn ${name} must enforce requireAccess for outsiders`
      ).rejects.toThrow('NOT_FOUND');
      expect(
        mocks.notFound,
        `${name} should throw notFound`
      ).toHaveBeenCalledTimes(1);
      expect(
        mocks.setCookie,
        `${name} must not set cookie for outsider`
      ).not.toHaveBeenCalled();
    }
  });
});

describe('cookie attributes and unknown-project not-found', () => {
  beforeEach(() => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
    mocks.getWorkspace.mockResolvedValue({ id: WS_AUTHORIZED, joined: true });
    mocks.getFeatureFlag.mockResolvedValue(true);
  });

  it('scopes the last-workspace cookie to RESEARCH_BASE with 180-day maxAge', async () => {
    await callLoadWorkspaceProjects({ data: { wsId: 'internal' } });

    expect(mocks.setCookie).toHaveBeenCalledWith(
      LAST_WORKSPACE_COOKIE,
      WS_AUTHORIZED,
      {
        path: RESEARCH_BASE,
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        maxAge: 60 * 60 * 24 * 180,
      }
    );
  });

  it('throws notFound for an unknown projectId in loadProject, loadProjectHome and loadProjectSettings', async () => {
    for (const invoke of [
      callLoadProject,
      callLoadProjectHome,
      callLoadProjectSettings,
    ]) {
      vi.clearAllMocks();
      mocks.getSatelliteAppSessionUser.mockResolvedValue(MEMBER_USER);
      mocks.getWorkspace.mockResolvedValue({ id: WS_AUTHORIZED, joined: true });
      mocks.getFeatureFlag.mockResolvedValue(true);

      await expect(
        invoke({ data: { wsId: 'internal', projectId: 'unknown-project' } })
      ).rejects.toThrow('NOT_FOUND');
      expect(mocks.notFound).toHaveBeenCalledTimes(1);
    }
  });
});
