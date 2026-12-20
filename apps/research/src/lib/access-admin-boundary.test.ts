/**
 * SR-2 / SR-6: the Research Worker holds a dedicated Supabase secret key. Its
 * admin client is read-only and limited to three access lookups
 * (membership, the research_app flag, permissions), reached only from four
 * functions in access.server.ts, each bound to the verified actor. The
 * static half parses every Research source (the app and the research-*
 * packages it ships) with a real parser; the dynamic half runs the real
 * lookups over a recording database and pins every query they issue. A new
 * admin call site, column, filter or query needs its own Security Desk ACK
 * and fails here first.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { staffActor } from './testing/access-harness-fake';
import { adminQueries, type DbState, ROWS } from './testing/admin-recorder';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const APP = 'apps/research';
const ACCESS = `${APP}/src/lib/access.server.ts`;
const ROOTS = [
  `${APP}/src`,
  `${APP}/cloudflare`,
  'packages/research-core/src',
  'packages/research-ui/src',
];

/** Function -> the admin-reaching names it alone may use. */
const ADMIN_FUNCTIONS: Record<string, readonly string[]> = {
  readResearchAccess: ['createAdminClient', 'readWorkspaceSecretValues'],
  readMemberWorkspaceId: ['createAdminClient'],
  listMemberWorkspaceIds: ['createAdminClient'],
  readCanManageSettings: ['getPermissions'],
};
const ACCESS_EXPORTS = ['readResearchUser', ...Object.keys(ADMIN_FUNCTIONS)];
const ACCESS_IMPORTS: Record<string, readonly string[]> = {
  '@tuturuuu/satellite/auth': ['getSatelliteAppSessionUser'],
  '@tuturuuu/supabase/next/server': ['createAdminClient'],
  '@tuturuuu/utils/constants': ['ROOT_WORKSPACE_ID', 'resolveWorkspaceId'],
  '@tuturuuu/utils/email/staff-session': ['isVerifiedTuturuuuStaffSession'],
  '@tuturuuu/utils/workspace-helper': ['getPermissions'],
  '@tuturuuu/utils/workspace-secrets/read': ['readWorkspaceSecretValues'],
  './access': ['ResearchAccess', 'resolveResearchAccess'],
  './landing': ['canManageResearchSettings', 'LANDING_CANDIDATE_LIMIT'],
};
/** Modules that create or reach a privileged Supabase client. */
const ADMIN_MODULE =
  /^(?:@tuturuuu\/supabase\/(?:next\/(?:server|secret-env)|request\/server)|@supabase\/(?:supabase-js|ssr)|@tuturuuu\/utils\/(?:workspace-helper|feature-flags|workspace-secrets))(?:\/|$)/u;
/** Identifiers that create or reach a privileged client or its key. */
const ADMIN_NAME =
  /^(?:createAdminClient|createDynamicAdminClient|createClient|createServerClient|createBrowserClient|useAdmin|forceAdmin|getWorkspace|getWorkspaces|getWorkspaceUser|getPermissions|getFeatureFlags?|requireFeatureFlags|isAnyFeatureFlagEnabled|areFeatureFlagsEnabled|verifySecret|verifyHasSecrets|getSecrets?|readWorkspaceSecretValues|getWorkspaceConfig|getWorkspaceTier|SUPABASE_SECRET_KEY|checkSecretEnvVariables)$/u;
/** Member names that write, call an RPC, reach storage or an unverified session. */
const WRITE_NAME =
  /^(?:insert|update|upsert|delete|rpc|storage|functions|auth|schema|getSession)$/u;

type Node = { type: string; start: number; [key: string]: unknown };

function walk(node: unknown, visit: (node: Node) => void) {
  if (Array.isArray(node)) for (const item of node) walk(item, visit);
  else if (node && typeof node === 'object') {
    if (typeof (node as Node).type === 'string') visit(node as Node);
    for (const value of Object.values(node)) walk(value, visit);
  }
}

function parse(path: string) {
  const result = parseSync(path, readFileSync(join(REPO, path), 'utf8'));
  expect(result.errors, path).toEqual([]);
  return result.program as unknown as { body: Node[] };
}

function sources(): string[] {
  return ROOTS.flatMap((root) =>
    readdirSync(join(REPO, root), { recursive: true, encoding: 'utf8' })
      .map((name) => `${root}/${name}`)
      .filter(
        (path) =>
          /\.(?:[cm]?[jt]sx?)$/u.test(path) &&
          !/\.d\.[cm]?ts$|\.test\.|\.runtime\.|\/testing\//u.test(path)
      )
  );
}

/** Module specifiers a file loads: static, re-exported, dynamic or required. */
function specifiers(program: { body: Node[] }) {
  const found: { value: string | null; node: Node }[] = [];
  walk(program, (node) => {
    const source = node.source as Node | undefined;
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      source
    )
      found.push({ value: String(source.value), node });
    if (node.type === 'ImportExpression')
      found.push({
        value: source?.type === 'Literal' ? String(source.value) : null,
        node,
      });
    const callee = node.callee as Node | undefined;
    if (
      node.type === 'CallExpression' &&
      callee?.type === 'Identifier' &&
      callee.name === 'require'
    ) {
      const arg = (node.arguments as Node[])[0];
      found.push({
        value: arg?.type === 'Literal' ? String(arg.value) : null,
        node,
      });
    }
  });
  return found;
}

/** An `access.server` module specifier, with or without a source extension. */
const ACCESS_SERVER = /(?:^|\/)access\.server(?:\.[cm]?[jt]sx?)?(?:[?#]|$)/u;

/** Admin names used as identifiers or as string-literal import/export names. */
const identifiers = (node: unknown) => {
  const names: string[] = [];
  walk(node, (child) => {
    if (child.type === 'Identifier' && ADMIN_NAME.test(String(child.name)))
      names.push(String(child.name));
    if (child.type === 'ImportSpecifier' || child.type === 'ExportSpecifier')
      for (const key of ['imported', 'exported', 'local']) {
        const name = child[key] as Node | undefined;
        if (name?.type === 'Literal' && ADMIN_NAME.test(String(name.value)))
          names.push(String(name.value));
      }
  });
  return names;
};

describe('SR-6: the admin client is reachable only from the allowlisted access lookups', () => {
  it('scans the app and every research-* package it ships', () => {
    const pkg = JSON.parse(
      readFileSync(join(REPO, APP, 'package.json'), 'utf8')
    ) as { dependencies: Record<string, string> };
    const shipped = Object.keys(pkg.dependencies)
      .filter((name) => name.startsWith('@tuturuuu/research-'))
      .map((name) => `packages/${name.slice('@tuturuuu/'.length)}/src`);
    expect(ROOTS).toEqual(expect.arrayContaining(shipped));
    expect(sources().length).toBeGreaterThan(20);
  });

  it('requires current Auth verification and forbids cached session decisions', () => {
    for (const path of [
      ACCESS,
      'packages/satellite/src/auth-request.ts',
      'packages/auth/src/supabase-session-user.ts',
      'packages/supabase/src/next/auth-session-user.ts',
    ]) {
      const calls: string[] = [];
      walk(parse(path), (node) => {
        if (node.type !== 'MemberExpression') return;
        const prop = node.property as Node;
        calls.push(String(prop.name ?? prop.value));
      });
      expect(calls, path).not.toContain('getSession');
      if (path.endsWith('/auth-session-user.ts'))
        expect(calls).toContain('getUser');
    }
  });

  it('no other Research source loads an admin module or names an admin API', () => {
    const offenders = sources()
      .filter((path) => path !== ACCESS)
      .flatMap((path) => {
        const program = parse(path);
        return [
          ...specifiers(program)
            .filter(({ value }) => value === null || ADMIN_MODULE.test(value))
            .map(({ value }) => `${path}: loads ${value ?? '(computed)'}`),
          ...identifiers(program).map((name) => `${path}: ${name}`),
          ...specifiers(program)
            .filter(
              ({ value }) =>
                value !== null &&
                ACCESS_SERVER.test(value) &&
                path !== `${APP}/src/lib/server-fns.ts`
            )
            .map(() => `${path}: imports access.server`),
        ];
      });
    expect(offenders).toEqual([]);
  });

  it('no shipped source imports a test-only module', () => {
    const offenders = sources().flatMap((path) =>
      specifiers(parse(path))
        .filter(({ value }) => value !== null && /\/testing\//u.test(value))
        .map(({ value }) => `${relative(REPO, path)}: ${value}`)
    );
    expect(offenders).toEqual([]);
  });

  it('access.server.ts has only the allowlisted imports, constants and functions', () => {
    const program = parse(ACCESS);
    const imports: Record<string, string[]> = {};
    const functions = new Map<string, Node>();
    const other: string[] = [];
    for (const node of program.body) {
      const declaration = node.declaration as Node | undefined;
      if (node.type === 'ImportDeclaration') {
        const source = String((node.source as Node).value);
        if (source in imports) other.push(`duplicate import ${source}`);
        const names: string[] = [];
        for (const s of node.specifiers as Node[]) {
          const imported = s.imported as Node | undefined;
          const local = String((s.local as Node).name);
          // Only `{ name }`: no alias, string name, namespace or default.
          if (
            s.type !== 'ImportSpecifier' ||
            imported?.type !== 'Identifier' ||
            imported.name !== local
          )
            other.push(`${s.type} ${local} from ${source}`);
          names.push(local);
        }
        imports[source] = names.sort();
      } else if (
        node.type === 'ExportNamedDeclaration' &&
        declaration?.type === 'FunctionDeclaration'
      )
        functions.set(String((declaration.id as Node).name), declaration);
      else if (node.type === 'TSTypeAliasDeclaration') continue;
      else if (
        node.type === 'VariableDeclaration' &&
        node.kind === 'const' &&
        (node.declarations as Node[]).every(
          (d) => (d.init as Node | undefined)?.type === 'Literal'
        )
      )
        continue;
      else other.push(`${node.type}@${node.start}`);
    }
    expect(other).toEqual([]);
    expect(imports).toEqual(
      Object.fromEntries(
        Object.entries(ACCESS_IMPORTS).map(([key, names]) => [
          key,
          [...names].sort(),
        ])
      )
    );
    expect([...functions.keys()].sort()).toEqual([...ACCESS_EXPORTS].sort());
    for (const [name, fn] of functions)
      expect(
        identifiers(fn.body).filter(
          (id) => !(ADMIN_FUNCTIONS[name] ?? []).includes(id)
        ),
        name
      ).toEqual([]);
  });

  it('access.server.ts never writes, calls an RPC, touches storage, computes a member or reads an unverified session', () => {
    const offenders: string[] = [];
    walk(parse(ACCESS), (node) => {
      const property = node.property as Node | undefined;
      if (node.type === 'MemberExpression' && node.computed) {
        if (property?.type !== 'Literal' || typeof property.value !== 'number')
          offenders.push(`computed member @${node.start}`);
      } else if (
        node.type === 'MemberExpression' &&
        WRITE_NAME.test(String(property?.name))
      )
        offenders.push(`.${String(property?.name)} @${node.start}`);
      if (node.type === 'Property' && node.computed)
        offenders.push(`computed property @${node.start}`);
      if (node.type === 'Property' && node.key) {
        const key = node.key as Node;
        if (WRITE_NAME.test(String(key.name ?? key.value)))
          offenders.push(`property ${String(key.name ?? key.value)}`);
      }
      if (node.type === 'ImportExpression') offenders.push('dynamic import');
      const callee = node.callee as Node | undefined;
      if (
        node.type === 'CallExpression' &&
        callee?.type === 'Identifier' &&
        callee.name === 'require'
      )
        offenders.push(`require @${node.start}`);
    });
    expect(offenders).toEqual([]);
  });

  it('SR-2: access.server.ts is called only after the verified actor resolves', () => {
    const fns = readFileSync(join(REPO, APP, 'src/lib/server-fns.ts'), 'utf8');
    expect(fns).toMatch(
      /const user = await readResearchUser\(\);\s+if \(!user\) return SIGNED_OUT;[\s\S]*listMemberWorkspaceIds\(user\)/u
    );
    expect(fns).toMatch(
      /if \(access\.kind === 'signed-out' \|\| !user\) return SIGNED_OUT;[\s\S]*readCanManageSettings\(access\.workspaceId, user\)/u
    );
  });
});

// ---- Dynamic proof over a recording database ----------------------------

const db = vi.hoisted((): DbState => ({
  queries: [],
  returned: [],
  violations: [],
}));

vi.mock('@tuturuuu/internal-api/workspace-config-ids', () => ({
  ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID:
    'ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL',
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => {
    db.violations.push('session read');
    return null;
  },
}));
vi.mock('@tuturuuu/supabase/next/server', async () => {
  const { recordingClient } = await import('./testing/admin-recorder');
  return {
    createAdminClient: async (options?: { noCookie?: boolean }) => {
      if (!options?.noCookie) db.violations.push('admin client with cookies');
      return recordingClient(db);
    },
    createClient: async () => {
      db.violations.push('session client');
      return recordingClient(db);
    },
  };
});

async function run<T>(call: () => Promise<T>) {
  db.queries.length = 0;
  db.returned.length = 0;
  db.violations.length = 0;
  const value = await call();
  return { value, queries: [...db.queries], returned: db.returned.join('\n') };
}

describe('SR-2 / SR-6: each real lookup issues exactly its pinned queries', () => {
  let access: typeof import('./access.server');
  beforeAll(async () => {
    access = await import('./access.server');
  });
  const {
    ACTOR,
    ACTOR_PERSONAL,
    OTHER_MEMBER,
    OTHER_PERSONAL,
    UNRELATED_SECRET,
    WS,
  } = ROWS;
  const actor = staffActor(ACTOR, 'actor@tuturuuu.com');

  it('membership: one query, the workspace id only, joined to the actor row', async () => {
    const result = await run(() =>
      access.readMemberWorkspaceId(WS, ACTOR, actor)
    );
    expect(result.value).toBe(WS);
    expect(result.queries).toEqual(adminQueries.membership(ACTOR, WS));
    expect(result.returned).not.toContain(OTHER_MEMBER);
    expect(db.violations).toEqual([]);
  });

  it.each(['labs', 'personal', ACTOR_PERSONAL])(
    'refuses %s before any admin query',
    async (ws) => {
      const result = await run(() =>
        access.readMemberWorkspaceId(ws, ACTOR, actor)
      );
      expect(result.value).toBeNull();
      expect(result.queries).toEqual([]);
      expect(db.violations).toEqual([]);
    }
  );

  it('membership of a workspace the actor is not in returns nothing', async () => {
    const result = await run(() =>
      access.readMemberWorkspaceId(WS, OTHER_MEMBER + 'x', {
        ...actor,
        id: OTHER_MEMBER + 'x',
      } as never)
    );
    expect(result.value).toBeNull();
    expect(result.returned).not.toContain(OTHER_MEMBER);
  });

  it('flag: the research_app row only; an unrelated secret never reaches Research', async () => {
    const result = await run(() => access.readResearchAccess(WS, actor));
    expect(result.returned).not.toContain(UNRELATED_SECRET);
    expect(result.value.access).toMatchObject({
      kind: 'allowed',
      workspaceId: WS,
    });
    expect(result.queries).toEqual([
      ...adminQueries.membership(ACTOR, WS),
      ...adminQueries.flag(ACTOR, WS),
    ]);
    expect(result.returned).not.toContain(OTHER_MEMBER);
    expect(db.violations).toEqual([]);
  });

  it('landing: the actor membership rows only', async () => {
    const result = await run(() => access.listMemberWorkspaceIds(actor));
    expect(result.value).toEqual([WS]);
    expect(result.returned).not.toContain(OTHER_PERSONAL);
    expect(result.queries).toEqual(adminQueries.landing(ACTOR));
    expect(db.violations).toEqual([]);
  });

  it('permissions: getPermissions({ user }) issues exactly its listed queries, none selecting *', async () => {
    const result = await run(() => access.readCanManageSettings(WS, actor));
    expect(result.value).toBe(true);
    expect(result.queries).toEqual(adminQueries.permissions(ACTOR, WS));
    expect(result.returned).not.toContain(UNRELATED_SECRET);
    expect(db.violations).toEqual([]);
  });

  it('no lookup ever selects *', () => {
    const all = Object.values(adminQueries).flatMap((build) =>
      build(ACTOR, WS)
    );
    expect(all.filter((query) => /select\([^)]*\*/u.test(query))).toEqual([]);
  });
});
