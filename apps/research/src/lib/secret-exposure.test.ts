/**
 * SR-3: the Research Worker's provisioned secrets never reach client code,
 * a response or a log. Names come from the SR-4 inventory; the values here
 * are canaries and no real value is ever read or printed. The emitted client
 * assets and runtime responses are scanned by the CI runtime check
 * (cloudflare/research.runtime.mjs) after the build.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const INVENTORY = JSON.parse(
  readFileSync(
    new URL(
      '../../../../scripts/ci/research-worker-bindings.json',
      import.meta.url
    ),
    'utf8'
  )
) as { bindings: { name: string; source: string }[] };
const SECRETS = INVENTORY.bindings
  .filter(({ source }) => source === 'provisioned')
  .map(({ name }) => name);
const CANARY = `canary-${'5a'.repeat(16)}`;
/** Value shapes of Supabase secret and service-role keys. */
const KEY_SHAPES = /sb_secret_|service_role|eyJhbGciOi/u;

const state = vi.hoisted(() => ({ fail: false }));

vi.mock('@tuturuuu/internal-api/workspace-config-ids', () => ({
  ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID:
    'ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL',
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => null,
}));

vi.mock('@tuturuuu/supabase/next/server', () => {
  const answer = (row?: unknown) =>
    Promise.resolve(
      state.fail
        ? {
            data: null,
            error: {
              code: 'XX000',
              message: 'lookup failed',
              details: 'lookup failed',
            },
          }
        : { data: row ?? [], error: null }
    );
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then')
          return (resolve: (value: unknown) => unknown) =>
            answer().then(resolve);
        if (prop === 'single' || prop === 'maybeSingle')
          return () =>
            answer({ id: 'ws', creator_id: 'creator', workspace_members: [] });
        return () => builder;
      },
    }
  );
  const client = {
    from: () => builder,
    schema: () => client,
    rpc: () => answer(null),
  };
  return {
    createAdminClient: async () => client,
    createClient: async () => client,
  };
});

function sources(dir: string): string[] {
  return readdirSync(join(APP, dir), { recursive: true, encoding: 'utf8' })
    .map((name) => join(dir, name))
    .filter(
      (path) =>
        /\.(?:ts|tsx|mts|mjs|css|json)$/u.test(path) &&
        !/\.test\.|\.runtime\.|\/testing\//u.test(path)
    );
}

function leaks(text: string): string[] {
  return [
    ...SECRETS.filter((name) => text.includes(name)),
    ...(text.includes(CANARY) ? ['canary value'] : []),
    ...(KEY_SHAPES.test(text) ? ['key-shaped value'] : []),
  ];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  state.fail = false;
});

describe('SR-3: provisioned secrets stay out of client code, responses and logs', () => {
  it('the inventory names three provisioned secrets', () => {
    expect(SECRETS).toEqual([
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'SUPABASE_SECRET_KEY',
    ]);
  });

  it('no Research source names a secret or holds a key-shaped value', () => {
    const found = [...sources('src'), ...sources('cloudflare')].flatMap(
      (path) =>
        leaks(readFileSync(join(APP, path), 'utf8')).map(
          (leak) => `${path}: ${leak}`
        )
    );
    expect(found).toEqual([]);
  });

  it('access lookups never print or return a secret, on success or failure', async () => {
    for (const name of SECRETS)
      vi.stubEnv(
        name,
        name.endsWith('_URL') ? `https://${CANARY}.invalid` : CANARY
      );
    const printed: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        printed.push(
          args
            .map((arg) =>
              arg instanceof Error
                ? `${arg.message} ${arg.stack ?? ''}`
                : (JSON.stringify(arg) ?? String(arg))
            )
            .join(' ')
        );
      });
    const { MEMBER, WORKSPACE } = await import('./testing/access-harness');
    const access = await import('./access.server');
    const results: unknown[] = [];
    for (const fail of [false, true]) {
      state.fail = fail;
      results.push(
        await access.readResearchUser(),
        await access.readMemberWorkspaceId(WORKSPACE.id, MEMBER.id, MEMBER),
        await access.listMemberWorkspaceIds(MEMBER.id),
        await access.readResearchAccess(WORKSPACE.id, MEMBER),
        await access.readCanManageSettings(WORKSPACE.id, MEMBER)
      );
    }
    expect(printed.length).toBeGreaterThan(0);
    expect(printed.flatMap(leaks)).toEqual([]);
    expect(leaks(JSON.stringify(results))).toEqual([]);
  });
});
