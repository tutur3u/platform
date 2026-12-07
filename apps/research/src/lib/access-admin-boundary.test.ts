/**
 * The Research Worker holds a dedicated Supabase secret key. Its admin client
 * is read-only and limited to three access lookups (membership, the
 * research_app flag, permissions), reached only from four functions in
 * access.server.ts, each bound to the verified actor. A new admin call site
 * needs its own Security Desk ACK and fails here first.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const ACCESS = 'src/lib/access.server.ts';

/** Function -> the admin-reaching names it alone may use. */
const ADMIN_FUNCTIONS: Record<string, readonly string[]> = {
  readResearchAccess: ['getFeatureFlag'],
  readMemberWorkspaceId: ['getWorkspace', 'useAdmin'],
  listMemberWorkspaceIds: ['createAdminClient'],
  readCanManageSettings: ['getPermissions'],
};
const ACCESS_EXPORTS = ['readResearchUser', ...Object.keys(ADMIN_FUNCTIONS)];

/** Names that reach the admin client directly or through a shared helper. */
const ADMIN_REACH =
  /\b(?:createAdminClient|useAdmin|forceAdmin|getWorkspace|getWorkspaces|getPermissions|getFeatureFlags?|areFeatureFlagsEnabled|verifySecret|getSecrets?|SUPABASE_SECRET_KEY|checkSecretEnvVariables)\b|@tuturuuu\/supabase\/next\/(?:server|secret-env)|@tuturuuu\/utils\/(?:workspace-helper|feature-flags|workspace-secrets)/gu;
const reachesAdmin = (line: string) =>
  new RegExp(ADMIN_REACH.source, 'u').test(line);
const ALLOWED_IMPORTS = [
  "import { createAdminClient } from '@tuturuuu/supabase/next/server';",
  "import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';",
  "import { getPermissions, getWorkspace } from '@tuturuuu/utils/workspace-helper';",
];
const WRITES =
  /\.(?:insert|update|upsert|delete|rpc)\s*\(|\.(?:storage|functions|auth\.admin)\b|getSession\s*\(/u;

function sources(dir: string): string[] {
  return readdirSync(join(APP, dir), { recursive: true, encoding: 'utf8' })
    .map((name) => join(dir, name))
    .filter(
      (path) =>
        /\.(?:ts|tsx|mts|mjs)$/u.test(path) &&
        !/\.test\.|\.runtime\.|\/testing\//u.test(path) &&
        !path.endsWith('.d.mts')
    );
}

/** Top-level function bodies of access.server.ts, by name. */
function functionBodies(source: string): Map<string, string> {
  const starts = [
    ...source.matchAll(/^export (?:async )?function (\w+)\(/gmu),
  ].map((match) => ({ name: match[1] as string, index: match.index ?? 0 }));
  return new Map(
    starts.map(({ name, index }, i) => [
      name,
      source.slice(index, starts[i + 1]?.index ?? source.length),
    ])
  );
}

describe('SR-6: the admin client is reachable only from the allowlisted access lookups', () => {
  it('no other Research source names an admin-reaching API', () => {
    const offenders = [...sources('src'), ...sources('cloudflare')]
      .filter((path) => path !== ACCESS)
      .flatMap((path) =>
        [...readFileSync(join(APP, path), 'utf8').matchAll(ADMIN_REACH)].map(
          (match) => `${relative(APP, join(APP, path))}: ${match[0]}`
        )
      );
    expect(offenders).toEqual([]);
  });

  it('access.server.ts uses each admin-reaching name only inside its allowlisted function', () => {
    const source = readFileSync(join(APP, ACCESS), 'utf8');
    const imports = source.split('\n').filter(reachesAdmin);
    expect(imports.filter((line) => line.startsWith('import ')).sort()).toEqual(
      [...ALLOWED_IMPORTS].sort()
    );

    const bodies = functionBodies(source);
    expect([...bodies.keys()].sort()).toEqual([...ACCESS_EXPORTS].sort());
    const preamble = source.slice(0, source.search(/^export /mu));
    expect(
      preamble
        .split('\n')
        .filter((line) => !line.startsWith('import ') && reachesAdmin(line))
    ).toEqual([]);
    for (const [name, body] of bodies) {
      const used = [...body.matchAll(ADMIN_REACH)].map((match) => match[0]);
      expect(
        used.filter((token) => !(ADMIN_FUNCTIONS[name] ?? []).includes(token)),
        name
      ).toEqual([]);
    }
  });

  it('access.server.ts never writes, calls an RPC, touches storage or reads an unverified session', () => {
    expect(readFileSync(join(APP, ACCESS), 'utf8')).not.toMatch(WRITES);
  });

  it('SR-2: each admin lookup is bound to the verified actor', () => {
    const bodies = functionBodies(readFileSync(join(APP, ACCESS), 'utf8'));
    expect(bodies.get('readResearchUser')).toContain(
      "getSatelliteAppSessionUser('research')"
    );
    expect(bodies.get('readMemberWorkspaceId')).toContain(
      'if (!actor || actor.id !== userId) return null;'
    );
    expect(bodies.get('readMemberWorkspaceId')).toContain(
      'getWorkspace(wsId, { useAdmin: true, user: actor })'
    );
    expect(bodies.get('listMemberWorkspaceIds')).toContain(
      ".eq('user_id', userId)"
    );
    expect(bodies.get('readCanManageSettings')).toContain(
      'getPermissions({ user, wsId: workspaceId })'
    );
    const fns = readFileSync(join(APP, 'src/lib/server-fns.ts'), 'utf8');
    expect(fns).toMatch(
      /const user = await readResearchUser\(\);\s+if \(!user\) return SIGNED_OUT;[\s\S]*listMemberWorkspaceIds\(user\.id\)/u
    );
    expect(fns).toMatch(
      /if \(access\.kind === 'signed-out' \|\| !user\) return SIGNED_OUT;[\s\S]*readCanManageSettings\(access\.workspaceId, user\)/u
    );
  });
});

// ---- Dynamic proof through the real shared helpers --------------------

const recorded = vi.hoisted(() => ({
  calls: [] as string[],
  violations: [] as string[],
  userFilters: [] as unknown[],
}));

// Source-only stand-in for a package entry that resolves through build output.
vi.mock('@tuturuuu/internal-api/workspace-config-ids', () => ({
  ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID:
    'ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL',
}));

// The actor is passed in; the session reader is never reached here.
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => {
    recorded.violations.push('session read');
    return null;
  },
}));

vi.mock('@tuturuuu/supabase/next/server', () => {
  const ACTOR = '11111111-1111-4111-8111-111111111111';
  const CREATOR = '44444444-4444-4444-8444-444444444444';
  const WS = '33333333-3333-4333-8333-333333333333';
  const READS = new Set([
    'select',
    'eq',
    'neq',
    'in',
    'is',
    'or',
    'not',
    'filter',
    'match',
    'order',
    'limit',
    'range',
    'ilike',
  ]);
  const RPCS: Record<string, unknown> = {
    'private.workspace_active_role_permissions': ['manage_workspace_settings'],
    'public.has_workspace_permission': true,
    'public._resolve_workspace_tier': 'FREE',
  };
  const rows: Record<string, Record<string, unknown>[]> = {
    workspaces: [
      {
        id: WS,
        handle: 'labs',
        name: 'Labs',
        personal: false,
        creator_id: CREATOR,
        workspace_members: [{ user_id: ACTOR }],
      },
    ],
    workspace_members: [{ ws_id: WS, user_id: ACTOR, type: 'MEMBER' }],
    workspace_secrets: [{ ws_id: WS, name: 'research_app', value: 'true' }],
    workspace_default_permissions: [],
    workspace_role_members: [],
  };
  const answer = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string) => {
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then')
            return (resolve: (value: unknown) => unknown) =>
              answer(rows[table] ?? null).then(resolve);
          if (prop === 'single' || prop === 'maybeSingle')
            return () => answer(rows[table]?.[0] ?? null);
          const name = String(prop);
          return (...args: unknown[]) => {
            recorded.calls.push(`${table}.${name}`);
            if (!READS.has(name)) recorded.violations.push(`${table}.${name}`);
            if (name === 'eq' && args[0] === 'user_id')
              recorded.userFilters.push(args[1]);
            return builder;
          };
        },
      }
    );
    if (!(table in rows)) recorded.violations.push(`table ${table}`);
    return builder;
  };
  const client = (schema: string): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'from') return (table: string) => query(table);
          if (prop === 'schema') return (next: string) => client(next);
          if (prop === 'rpc')
            return (name: string, args: Record<string, unknown>) => {
              const key = `${schema}.${name}`;
              recorded.calls.push(`rpc ${key}`);
              if (!(key in RPCS)) recorded.violations.push(`rpc ${key}`);
              if ('p_user_id' in args)
                recorded.userFilters.push(args.p_user_id);
              return answer(RPCS[key] ?? null);
            };
          if (prop === 'then') return undefined;
          recorded.violations.push(`client.${String(prop)}`);
          return undefined;
        },
      }
    );
  return {
    createAdminClient: async () => client('public'),
    createClient: async () => {
      recorded.violations.push('session client');
      return client('public');
    },
  };
});

describe('SR-6: the real lookups issue only reads and stable functions', () => {
  it('membership, flag and permission reads stay read-only and actor-scoped', async () => {
    const { MEMBER, WORKSPACE } = await import('./testing/access-harness');
    const access = await import('./access.server');
    recorded.calls.length = 0;
    recorded.violations.length = 0;
    recorded.userFilters.length = 0;

    expect(
      await access.readMemberWorkspaceId(WORKSPACE.id, MEMBER.id, MEMBER)
    ).toBe(WORKSPACE.id);
    expect(await access.listMemberWorkspaceIds(MEMBER.id)).toEqual([
      WORKSPACE.id,
    ]);
    expect(
      (await access.readResearchAccess(WORKSPACE.id, MEMBER)).access
    ).toMatchObject({ kind: 'allowed', workspaceId: WORKSPACE.id });
    expect(await access.readCanManageSettings(WORKSPACE.id, MEMBER)).toBe(true);

    expect(recorded.violations).toEqual([]);
    expect(recorded.calls).toContain('workspace_secrets.select');
    expect(recorded.calls).toContain(
      'rpc private.workspace_active_role_permissions'
    );
    expect(recorded.userFilters.length).toBeGreaterThan(0);
    expect(new Set(recorded.userFilters)).toEqual(new Set([MEMBER.id]));
  });
});
