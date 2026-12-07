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
    const found = [...sources('src'), ...sources('cloudflare')].flatMap(
      (path) =>
        leaks(readFileSync(join(APP, path), 'utf8')).map(
          (leak) => `${path}: ${leak}`
        )
    );
    expect(found).toEqual([]);
  });

  it(
    'the real secret reader and admin client never print or return a secret, on any outbound result',
    { timeout: 40_000 },
    async () => {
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
      const outbound: string[] = [];
      let mode: (typeof MODES)[number] = 'ok';
      vi.stubGlobal(
        'fetch',
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          outbound.push(
            `${request.url} ${[...request.headers].map(([k, v]) => `${k}=${v}`).join(' ')}`
          );
          if (mode === 'throw')
            throw new TypeError(`fetch failed for ${request.url}`);
          return new Response(
            mode === 'ok'
              ? '[]'
              : JSON.stringify({
                  code: 'XX000',
                  message: `upstream said ${request.url}`,
                  details: request.headers.get('apikey'),
                }),
            {
              status: mode === 'ok' ? 200 : mode,
              headers: { 'content-type': 'application/json' },
            }
          );
        }
      );
      const { MEMBER, WORKSPACE } = await import('./testing/access-harness');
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
        // supabase-js retries a network failure with backoff; one Research
        // query and one shared-helper path above cover that mode.
        if (next !== 'throw')
          results.push(
            await access.listMemberWorkspaceIds(MEMBER.id),
            await access.readResearchAccess(WORKSPACE.id, MEMBER)
          );
      }
      // The canaries were really read and sent: the key in the request headers
      // and the URL as the request origin.
      expect(outbound.some((line) => line.includes(`apikey=${CANARY}`))).toBe(
        true
      );
      expect(
        outbound.every((line) => line.startsWith(`https://${CANARY}.invalid/`))
      ).toBe(true);
      expect(printed.length).toBeGreaterThan(0);
      expect(printed.flatMap(leaks)).toEqual([]);
      expect(leaks(JSON.stringify(results))).toEqual([]);
    }
  );
});
