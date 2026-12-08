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

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
/** The app and every research-* package it ships (the SR-6 guard pins the list). */
const ROOTS = [
  'apps/research/src',
  'apps/research/cloudflare',
  'packages/research-core/src',
  'packages/research-ui/src',
];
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
/** One distinct canary per provisioned secret, so each is proven read. */
const CANARIES: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: `canary-url-${'5a'.repeat(12)}`,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: `canary-pub-${'6b'.repeat(12)}`,
  SUPABASE_SECRET_KEY: `canary-sec-${'7c'.repeat(12)}`,
};
const ORIGIN = `https://${CANARIES.NEXT_PUBLIC_SUPABASE_URL}.invalid`;
/** Value shapes of Supabase secret and service-role keys. */
const KEY_SHAPES = /sb_secret_|service_role|eyJhbGciOi/u;

// Source-only stand-in for a package entry that resolves through build output.
vi.mock('@tuturuuu/internal-api/workspace-config-ids', () => ({
  ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL_CONFIG_ID:
    'ENABLE_GUEST_SELF_JOIN_FROM_WORKSPACE_USER_EMAIL',
}));

// The internal API client (HTTP helpers, no secret read) has no source
// entry here; the session reader only reaches it for profile reads.
vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserProfile: async () => null,
  withForwardedInternalApiAuth: (_request: unknown, run: () => unknown) =>
    run(),
}));

/** Outbound answers: success, auth rejection, server error, network failure. */
const MODES = ['ok', 401, 500, 'throw'] as const;

function sources(dir: string): string[] {
  return readdirSync(join(REPO, dir), { recursive: true, encoding: 'utf8' })
    .map((name) => join(dir, name))
    .filter(
      (path) =>
        /\.(?:[cm]?[jt]sx?|css|json)$/u.test(path) &&
        !/\.test\.|\.runtime\.|\/testing\//u.test(path)
    );
}

function leaks(text: string): string[] {
  return [
    ...SECRETS.filter((name) => text.includes(name)),
    ...Object.values(CANARIES)
      .filter((canary) => text.includes(canary))
      .map(() => 'canary value'),
    ...(KEY_SHAPES.test(text) ? ['key-shaped value'] : []),
  ];
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
    const found = ROOTS.flatMap(sources).flatMap((path) =>
      leaks(readFileSync(join(REPO, path), 'utf8')).map(
        (leak) => `${path}: ${leak}`
      )
    );
    expect(found).toEqual([]);
  });

  it(
    'the real secret reader and admin client never print or return a secret, on any outbound result',
    { timeout: 60_000 },
    async () => {
      for (const name of SECRETS)
        vi.stubEnv(
          name,
          name.endsWith('_URL') ? ORIGIN : String(CANARIES[name])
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
      const { MEMBER, WORKSPACE } =
        await import('./testing/access-harness-fake');
      /** Rows a successful PostgREST read answers with, by table or RPC. */
      const ROWS: Record<string, unknown[]> = {
        workspaces: [{ id: WORKSPACE.id, creator_id: 'someone-else' }],
        workspace_members: [{ ws_id: WORKSPACE.id, type: 'MEMBER' }],
        workspace_secrets: [{ name: 'research_app', value: 'true' }],
        workspace_active_role_permissions: [],
        workspace_default_permissions: [],
      };
      const outbound: string[] = [];
      const flagReads = new Set<string>();
      let mode: (typeof MODES)[number] = 'ok';
      // Membership answers with the workspace row so the flag lookup after
      // it runs under every outbound result.
      let memberAlways = false;
      vi.stubGlobal(
        'fetch',
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          outbound.push(
            `${request.url} ${[...request.headers].map(([k, v]) => `${k}=${v}`).join(' ')}`
          );
          const target = new URL(request.url).pathname.split('/').at(-1) ?? '';
          if (target === 'workspace_secrets') flagReads.add(String(mode));
          const answer =
            mode === 'ok' || (memberAlways && target === 'workspaces')
              ? 'ok'
              : mode;
          if (answer === 'throw')
            throw new TypeError(`fetch failed for ${request.url}`);
          const rows = ROWS[target] ?? [];
          const single = request.headers
            .get('accept')
            ?.includes('vnd.pgrst.object');
          return new Response(
            answer === 'ok'
              ? JSON.stringify(single ? rows[0] : rows)
              : JSON.stringify({
                  code: 'XX000',
                  message: `upstream said ${request.url}`,
                  details: request.headers.get('apikey'),
                }),
            {
              status: answer === 'ok' ? 200 : answer,
              headers: { 'content-type': 'application/json' },
            }
          );
        }
      );
      const access = await import('./access.server');
      const results: unknown[] = [];
      for (const next of MODES) {
        mode = next;
        results.push(
          await access
            .readResearchUser()
            .catch((error: Error) => error.message),
          await access.readMemberWorkspaceId(WORKSPACE.id, MEMBER.id, MEMBER),
          await access.readCanManageSettings(WORKSPACE.id, MEMBER)
        );
        memberAlways = true;
        results.push(await access.readResearchAccess(WORKSPACE.id, MEMBER));
        memberAlways = false;
        // supabase-js retries a network failure with backoff; the Research
        // queries and the shared-helper path above cover that mode.
        if (next !== 'throw')
          results.push(await access.listMemberWorkspaceIds(MEMBER.id));
      }
      // The flag lookup ran under every outbound result, and on success the
      // permission paths past membership ran too.
      expect([...flagReads].sort()).toEqual(MODES.map(String).sort());
      for (const path of [
        'workspace_active_role_permissions',
        'workspace_default_permissions',
      ])
        expect(
          outbound.some((line) => line.includes(path)),
          path
        ).toBe(true);
      // The canaries were really read and sent: the key in the request headers
      // and the URL as the request origin.
      expect(
        outbound.some((line) =>
          line.includes(`apikey=${CANARIES.SUPABASE_SECRET_KEY}`)
        )
      ).toBe(true);
      expect(outbound.every((line) => line.startsWith(`${ORIGIN}/`))).toBe(
        true
      );
      expect(printed.length).toBeGreaterThan(0);
      expect(printed.flatMap(leaks)).toEqual([]);
      expect(leaks(JSON.stringify(results))).toEqual([]);
    }
  );
});
