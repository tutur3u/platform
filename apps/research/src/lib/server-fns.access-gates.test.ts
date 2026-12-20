import { beforeEach, describe, expect, it, vi } from 'vitest';

// Server functions are called directly here, as a client can call them over
// RPC without any loader. Only the transport (createServerFn), the request
// accessors, the session read and the flag read are replaced; the access
// adapter and getWorkspace's membership read are the real ones.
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
  const { readCookie, world } = await import('./testing/access-harness-fake');
  return {
    getRequest: () => world.request,
    getCookie: (name: string) => readCookie(name),
    setCookie: (name: string, value: string, options: object) =>
      world.setCookies.push({ name, value, options: { ...options } }),
  };
});
vi.mock('@tuturuuu/satellite/auth', async () => {
  const { world } = await import('./testing/access-harness-fake');
  return { getSatelliteAppSessionUser: async () => world.actor };
});
vi.mock('@tuturuuu/utils/feature-flags/core', async () => {
  const { readFlag } = await import('./testing/access-harness-fake');
  return { getFeatureFlag: readFlag };
});
vi.mock('@tuturuuu/supabase/next/server', async (importOriginal) => {
  const { fakeAdminClient } = await import('./testing/access-harness-fake');
  return {
    ...(await importOriginal<object>()),
    createAdminClient: async () => fakeAdminClient(),
  };
});
vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => {
  const { fakePermissions } = await import('./testing/access-harness-fake');
  return {
    ...(await importOriginal<object>()),
    getPermissions: async () => fakePermissions(),
  };
});

import { readMemberWorkspaceId, readCanManageSettings } from './access.server';
import {
  GATED_SERVER_FUNCTIONS,
  LANDING_SERVER_FUNCTIONS,
  PUBLIC_SERVER_FUNCTIONS,
} from './testing/server-fn-classes';
import * as serverFns from './server-fns';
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
} from './testing/access-harness-fake';

type Call = (input?: { data?: unknown }) => Promise<unknown>;

const fns = serverFns as unknown as Record<string, Call & { method?: string }>;
const call = (name: string, wsId: string) =>
  fns[name]!(GATED_SERVER_FUNCTIONS[name]!(wsId));

beforeEach(resetWorld);

describe('server function inventory', () => {
  it('lists every exported server function in exactly one access class', () => {
    const exported = Object.entries(fns)
      .filter(([, value]) => typeof value?.method === 'string')
      .map(([name]) => name)
      .sort();
    const classified = [
      ...Object.keys(GATED_SERVER_FUNCTIONS),
      ...Object.keys(PUBLIC_SERVER_FUNCTIONS),
      ...LANDING_SERVER_FUNCTIONS,
    ].sort();
    expect(exported).toEqual(classified);
  });
});

describe.each(Object.keys(GATED_SERVER_FUNCTIONS))('%s', (name) => {
  it('refuses a verified staff guest on direct data calls', async () => {
    world.membershipType = 'GUEST';
    await expectNotFound(() => call(name, WORKSPACE.id));
    expect(world.flagReads).toEqual([]);
    expect(world.setCookies).toEqual([]);
  });

  it.each(['member@example.invalid', 'contractor@xwf.tuturuuu.com'])(
    'refuses non-staff root member %s without any privileged read',
    async (email) => {
      world.actor = { ...MEMBER, email };
      await expectNotFound(() => call(name, WORKSPACE.handle));
      expect(world.workspaceReads).toEqual([]);
      expect(world.flagReads).toEqual([]);
      expect(world.setCookies).toEqual([]);
    }
  );
  it.each(['personal', 'labs', '33333333-3333-4333-8333-333333333333'])(
    'refuses another enabled workspace %s',
    async (id) => {
      world.flags.set(id, true);
      world.members.set(id, [MEMBER.id]);
      await expectNotFound(() => call(name, id));
      expect(world.workspaceReads).toEqual([]);
      expect(world.flagReads).toEqual([]);
      expect(world.setCookies).toEqual([]);
    }
  );

  it('answers a staff member of the root workspace with research_app on', async () => {
    await expect(call(name, WORKSPACE.handle)).resolves.toMatchObject({
      kind: 'ok',
    });
    expect(world.setCookies).toEqual([
      {
        name: 'research_last_ws',
        value: WORKSPACE.id,
        options: {
          path: '/research',
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          maxAge: 15_552_000,
        },
      },
    ]);
  });

  it('is not found when research_app is off', async () => {
    world.flags.set(WORKSPACE.id, false);
    await expectNotFound(() => call(name, WORKSPACE.id));
    await expectNotFound(() => call(name, WORKSPACE.handle));
    expect(world.setCookies).toEqual([]);
  });

  it('is not found for a non-member who knows the workspace id', async () => {
    world.actor = OUTSIDER;
    await expectNotFound(() => call(name, WORKSPACE.id));
    expect(world.flagReads).toEqual([]);
    expect(world.setCookies).toEqual([]);
  });

  it('is not found for a non-member who knows the workspace handle', async () => {
    world.actor = OUTSIDER;
    await expectNotFound(() => call(name, WORKSPACE.handle));
    expect(world.flagReads).toEqual([]);
    expect(world.setCookies).toEqual([]);
  });

  it('is not found for an unknown workspace', async () => {
    await expectNotFound(() => call(name, 'nowhere'));
  });

  it('answers signed-out without reading the workspace or flag', async () => {
    world.actor = null;
    await expect(call(name, WORKSPACE.handle)).resolves.toEqual(
      serverFns.SIGNED_OUT
    );
    expect(world.workspaceReads).toEqual([]);
    expect(world.flagReads).toEqual([]);
    expect(world.setCookies).toEqual([]);
  });
});

describe('loadLandingWorkspace', () => {
  const land = () => fns.loadLandingWorkspace!();

  it.each([
    { email: 'nonstaff@example.invalid' },
    { email: 'contractor@xwf.tuturuuu.com' },
    { identities: [] },
    { email_confirmed_at: undefined },
    { app_metadata: { qa_test: true } },
  ])('refuses ineligible root member %j', async (change) => {
    world.actor = { ...MEMBER, ...change };
    await expectNotFound(land);
    expect(world.workspaceReads).toEqual([]);
    expect(world.flagReads).toEqual([]);
  });

  it('rejects a contractor with a root last-used cookie', async () => {
    world.actor = { ...MEMBER, email: 'contractor@xwf.tuturuuu.com' };
    world.request = new Request('https://tuturuuu.com/research', {
      headers: { cookie: 'research_last_ws=' + WORKSPACE.id },
    });
    await expectNotFound(land);
    expect(world.workspaceReads).toEqual([]);
    expect(world.flagReads).toEqual([]);
    expect(world.setCookies).toEqual([]);
  });

  it('lands a member on the workspace with research_app on', async () => {
    await expect(land()).resolves.toEqual({
      kind: 'ok',
      wsId: WORKSPACE.handle,
    });
  });

  it('is not found when research_app is off', async () => {
    world.flags.set(WORKSPACE.id, false);
    await expectNotFound(land);
  });

  it('is not found for a non-member, even with a forged last-used cookie', async () => {
    world.actor = OUTSIDER;
    world.request = new Request('https://tuturuuu.com/research', {
      headers: { cookie: `research_last_ws=${WORKSPACE.id}` },
    });
    await expectNotFound(land);
    expect(world.flagReads).toEqual([]);
  });

  it('excludes root guests from landing candidates and denies a forged cookie', async () => {
    world.membershipType = 'GUEST';
    await expectNotFound(land);
    expect(world.workspaceReads).toEqual([]);
    world.request = new Request('https://tuturuuu.com/research', {
      headers: { cookie: 'research_last_ws=' + WORKSPACE.id },
    });
    await expectNotFound(land);
    expect(world.flagReads).toEqual([]);
    expect(world.setCookies).toEqual([]);
  });

  it('answers signed-out without reading memberships', async () => {
    world.actor = null;
    await expect(land()).resolves.toEqual(serverFns.SIGNED_OUT);
    expect(world.workspaceReads).toEqual([]);
  });
});

describe('loadLocale', () => {
  it('reads no session or workspace', async () => {
    world.actor = null;
    world.request = new Request('https://tuturuuu.com/research', {
      headers: { 'accept-language': 'vi-VN,vi;q=0.9' },
    });
    await expect(fns.loadLocale!()).resolves.toBe('vi');
    expect(world.workspaceReads).toEqual([]);
  });
});

describe('loadProjectSettings', () => {
  const settings = () => call('loadProjectSettings', WORKSPACE.handle);

  it('is read-only for a plain member', async () => {
    await expect(settings()).resolves.toEqual({ kind: 'ok', canManage: false });
  });

  it('lets a settings manager manage', async () => {
    world.permissions = ['manage_workspace_settings'];
    await expect(settings()).resolves.toEqual({ kind: 'ok', canManage: true });
  });
});

describe('readMemberWorkspaceId', () => {
  it('answers only for the verified actor and the workspace it is given', async () => {
    await expect(
      readMemberWorkspaceId(WORKSPACE.handle, MEMBER.id, MEMBER)
    ).resolves.toBe(WORKSPACE.id);
    await expect(
      readMemberWorkspaceId(WORKSPACE.handle, OUTSIDER.id, MEMBER)
    ).resolves.toBeNull();
    await expect(
      readMemberWorkspaceId(WORKSPACE.handle, MEMBER.id, null)
    ).resolves.toBeNull();
    await expect(
      readMemberWorkspaceId('nowhere', MEMBER.id, MEMBER)
    ).resolves.toBeNull();
    expect(world.workspaceReads).toEqual([
      {
        'workspace_members.user_id': MEMBER.id,
        'workspace_members.type': 'MEMBER',
        id: WORKSPACE.id,
      },
    ]);
  });
});

describe('direct permission checks', () => {
  it('denies guest settings grants even for verified staff', async () => {
    world.permissions = ['manage_workspace_settings'];
    await expect(readCanManageSettings(WORKSPACE.id, MEMBER)).resolves.toBe(
      true
    );
    world.membershipType = 'GUEST';
    await expect(readCanManageSettings(WORKSPACE.id, MEMBER)).resolves.toBe(
      false
    );
  });

  it('denies a contractor before a direct membership or settings lookup', async () => {
    const actor = { ...MEMBER, email: 'contractor@xwf.tuturuuu.com' };
    world.permissions = ['manage_workspace_settings'];
    await expect(
      readMemberWorkspaceId(WORKSPACE.id, actor.id, actor)
    ).resolves.toBeNull();
    await expect(readCanManageSettings(WORKSPACE.id, actor)).resolves.toBe(
      false
    );
    expect(world.workspaceReads).toEqual([]);
  });
});

describe('signInRedirect', () => {
  it('sends a signed-out visitor only to the safe Research sign-in path', async () => {
    const own = `/research/en/${WORKSPACE.handle}/${PROJECT_ID}/home`;
    expectSafeSignIn(
      await redirectTarget(() => serverFns.signInRedirect(own)),
      own
    );
  });

  it.each([
    '//evil.example/research',
    'https://evil.example/research',
    '/\\evil.example',
    '/research/../login',
    '/researchlab',
    '/elsewhere',
    '/research/login',
    'javascript:alert(1)',
    '',
  ])('never returns to %j outside the Research mount', async (next) => {
    expectSafeSignIn(
      await redirectTarget(() => serverFns.signInRedirect(next)),
      '/research'
    );
  });
});
