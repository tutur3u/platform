import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  appRouteEntries,
  DEFAULT_APP_DIR,
  inSubtree,
  loadFamilies,
  PROBE_ENTRIES,
  routePathFor,
} from '../opennext/prune';
import { loadVinextFamilies, planVinextPrune } from './prune';

const { config } = loadVinextFamilies();
const { deny } = loadFamilies().config;
const plans = config.families
  .filter((family) => family.enabled)
  .map((family) => planVinextPrune(family.id));

function isNodeOnly(rel: string) {
  const routePath = routePathFor(rel);
  return (
    routePath !== null &&
    config.nodeOnly.some((entry) => inSubtree(routePath, entry))
  );
}

describe('vinext route families', () => {
  it('assigns every routable entry except Node-only ones to exactly one family', () => {
    const owners = new Map<string, string[]>();
    for (const plan of plans) {
      for (const rel of plan.keep) {
        if (PROBE_ENTRIES.includes(rel)) continue;
        owners.set(rel, [...(owners.get(rel) ?? []), plan.family]);
      }
    }
    for (const rel of appRouteEntries()) {
      if (PROBE_ENTRIES.includes(rel) || routePathFor(rel) === null) continue;
      expect(owners.get(rel) ?? [], rel).toHaveLength(isNodeOnly(rel) ? 0 : 1);
    }
  });

  it('keeps the global deny list in api-ops only', () => {
    for (const plan of plans) {
      for (const rel of plan.keep) {
        if (PROBE_ENTRIES.includes(rel)) continue;
        const routePath = routePathFor(rel) as string;
        const denied = deny.some((entry) => inSubtree(routePath, entry));
        expect(denied, `${plan.family}: ${rel}`).toBe(
          plan.family === 'api-ops'
        );
      }
    }
  });

  it('serves the sharp image routes from api-core', () => {
    const { keep } = planVinextPrune('api-core');
    expect(keep).toContain('api/v1/users/me/avatar/upload/route.ts');
    expect(keep).toContain('api/v1/product-feedback/route.ts');
  });

  it('enables Meet hosting and classroom policy on Workers serving the gated routes', async () => {
    const families = new Set(['']);
    for (const route of [
      'api/v1/workspaces/[wsId]/meetings/route.ts',
      'api/v1/workspaces/[wsId]/meetings/[meetingId]/realtime-token/route.ts',
      'api/v1/integrations/upskii/live-class/route.ts',
      '[locale]/(auth)/integrations/upskii/live-class-permission/page.tsx',
    ]) {
      const owners = plans.filter(({ keep }) => keep.includes(route));
      expect(owners.length, route).toBeGreaterThan(0);
      for (const { family } of owners) families.add(family);
    }

    try {
      for (const family of families) {
        vi.resetModules();
        vi.stubEnv('WEB_VINEXT_FAMILY', family);
        const { default: config } = await import('../../cloudflare.config');
        expect(config.worker, family || 'unsplit').toMatchObject({
          env: {
            MEET_CLASSROOM_LIMITS_ENABLED: { type: 'text', value: 'true' },
            MEET_PAID_TIER_HOSTING_ENABLED: { type: 'text', value: 'true' },
          },
        });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('serves the ChatGPT credential routes from api-ops', () => {
    expect(config.nodeOnly).toEqual([]);
    const { keep } = planVinextPrune('api-ops');
    for (const rel of [
      'api/ai/chatgpt/route.ts',
      'api/ai/chatgpt/new/route.ts',
      'api/v1/users/chatgpt/route.ts',
    ]) {
      expect(keep).toContain(rel);
    }
  });

  it('binds the ChatGPT credential bucket on api-ops only', async () => {
    const workerEnv = async (family?: string) => {
      vi.resetModules();
      if (family) vi.stubEnv('WEB_VINEXT_FAMILY', family);
      else vi.stubEnv('WEB_VINEXT_FAMILY', '');
      const { default: config } = await import('../../cloudflare.config');
      vi.unstubAllEnvs();
      return (config as { worker: { env: Record<string, unknown> } }).worker
        .env;
    };
    expect((await workerEnv('api-ops')).CHATGPT_FILES).toMatchObject({
      type: 'r2',
      name: 'tuturuuu-web-chatgpt-files',
    });
    expect((await workerEnv()).CHATGPT_FILES).toMatchObject({ type: 'r2' });
    for (const family of ['api-core', 'public-auth', 'dashboard', 'web-rest']) {
      expect((await workerEnv(family)).CHATGPT_FILES, family).toBeFalsy();
    }
  });

  // The hosted publisher refuses a version whose binding names differ from the
  // serving one, so a build with the workspace key variables off must match the
  // serving set name for name.
  it('adds no binding to any Worker with every workspace key variable off', async () => {
    const everyWorker = [
      'ABUSE_GUARD',
      'ABUSE_GUARD_FAMILIES',
      'ABUSE_GUARD_KEY_PEPPER',
      'ADMIN_AI_PROVIDERS_ENABLED',
      'APP_COORDINATION_TOKEN_DISABLE_SUPABASE_FALLBACK',
      'ASSETS',
      'IMAGES',
      'MEET_CLASSROOM_LIMITS_ENABLED',
      'MEET_PAID_TIER_HOSTING_ENABLED',
      'NATIVE_INTEGRITY_STORE',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'NEXT_PUBLIC_SUPABASE_URL',
      'ROOT_WORKSPACE_ID',
      'SUPABASE_SECRET_KEY',
      'SUPABASE_URL',
      'TRUSTED_PROXY',
      'TUTURUUU_APP_COORDINATION_SECRET',
      'TUTURUUU_DEPLOY_ENV',
      'TUTURUUU_SERVICE_NAME',
    ];
    try {
      // `false` is what the build workflow passes for an unset variable.
      for (const off of [undefined, 'false']) {
        for (const family of ['', ...config.families.map(({ id }) => id)]) {
          vi.resetModules();
          vi.stubEnv('WEB_VINEXT_FAMILY', family);
          vi.stubEnv('AI_BYOK_ENABLED', off);
          vi.stubEnv('ADMIN_AI_PROVIDERS_ENABLED', off);
          vi.stubEnv('AI_BYOK_REVOKE_BINDING_ENABLED', off);
          vi.stubEnv('SSO_SIGNER_BINDING_ENABLED', off);
          vi.stubEnv('SSO_SAML_ENABLED', 'true');
          vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
          vi.stubEnv('PLATFORM_DEPLOYMENT_STAMP', '');
          const { default: web } = await import('../../cloudflare.config');
          const emitted = Object.entries(web.worker.env)
            .filter(([, binding]) => binding)
            .map(([name]) => name);
          const servesApiCore = !family || family === 'api-core';
          const servesApiOps = !family || family === 'api-ops';
          expect(emitted.sort(), family || 'unsplit').toEqual(
            [
              ...everyWorker,
              ...(servesApiCore
                ? ['CRON_CONTROL', 'MEET_REALTIME_TOKEN_SECRET']
                : []),
              ...(servesApiOps ? ['CHATGPT_FILES'] : []),
            ].sort()
          );
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('emits the whole SSO set on the two Workers that serve it', async () => {
    const list = JSON.stringify({ client: ['fingerprint'] });
    const text = [
      'SSO_SAML_ENABLED',
      'SSO_SAML_ORIGIN',
      'SSO_SAML_TRUSTED_CERTIFICATES',
    ];
    const consent = [...text, 'SSO_SAML_TRANSACTION_SECRET'];
    const api = [
      ...consent,
      'SSO_SIGNER',
      'SSO_SIGNER_PERMIT_KEY',
      'SSO_SIGNER_REQUEST_KEY',
    ];
    try {
      for (const enabled of [undefined, 'true']) {
        for (const family of ['', ...config.families.map(({ id }) => id)]) {
          vi.resetModules();
          vi.stubEnv('WEB_VINEXT_FAMILY', family);
          vi.stubEnv('SSO_SIGNER_BINDING_ENABLED', 'true');
          vi.stubEnv('SSO_SAML_ENABLED', enabled);
          vi.stubEnv('SSO_SAML_TRUSTED_CERTIFICATES', list);
          const { default: web } = await import('../../cloudflare.config');
          const env = web.worker.env as Record<string, unknown>;
          const emitted = Object.keys(env)
            .filter((name) => name.startsWith('SSO_') && env[name])
            .sort();
          const expected =
            !family || family === 'api-core'
              ? api
              : family === 'public-auth'
                ? consent
                : [];
          expect(emitted, family || 'unsplit').toEqual([...expected].sort());
          if (expected.length === 0) continue;
          expect(env.SSO_SAML_ENABLED).toMatchObject({
            type: 'text',
            value: enabled === 'true' ? 'true' : 'false',
          });
          expect(env.SSO_SAML_TRUSTED_CERTIFICATES).toMatchObject({
            type: 'text',
            value: list,
          });
          expect(env.SSO_SAML_TRANSACTION_SECRET).toMatchObject({
            type: 'secret',
          });
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('emits the secrets bindings only behind their variables', async () => {
    try {
      for (const family of ['', ...config.families.map(({ id }) => id)]) {
        for (const [flag, adminFlag, sticky] of [
          [undefined, undefined, undefined],
          ['false', 'false', 'false'],
          ['false', 'false', 'true'],
          ['true', 'false', 'false'],
          ['false', 'true', 'false'],
        ]) {
          vi.resetModules();
          vi.stubEnv('WEB_VINEXT_FAMILY', family);
          vi.stubEnv('AI_BYOK_ENABLED', flag);
          vi.stubEnv('ADMIN_AI_PROVIDERS_ENABLED', adminFlag);
          vi.stubEnv('AI_BYOK_REVOKE_BINDING_ENABLED', sticky);
          const { default: config } = await import('../../cloudflare.config');
          const { env } = config.worker;
          if (flag === 'true') {
            expect(env.AI_BYOK_ENABLED).toMatchObject({
              type: 'text',
              value: 'true',
            });
          } else {
            expect(env.AI_BYOK_ENABLED).toBeFalsy();
          }
          const servesKeys = !family || family === 'api-core';
          const flagOn = flag === 'true' || adminFlag === 'true';
          if (servesKeys && flagOn) {
            expect(env.WORKSPACE_SECRETS).toMatchObject({
              type: 'worker',
              worker: 'tuturuuu-workspace-secrets',
              exportName: 'WebSecrets',
            });
          } else {
            expect(env.WORKSPACE_SECRETS).toBeFalsy();
          }
          // The sticky variable alone keeps stored keys removable.
          if (servesKeys && (flagOn || sticky === 'true')) {
            expect(env.WORKSPACE_AI_KEY_REVOKE).toMatchObject({
              type: 'worker',
              worker: 'tuturuuu-workspace-secrets',
              exportName: 'WebAiKeyRevocation',
            });
          } else {
            expect(env.WORKSPACE_AI_KEY_REVOKE).toBeFalsy();
          }
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('emits the cohort allowlist and expiry only with BYOK on', async () => {
    const allowlist =
      '39120000-0000-4000-8000-0000000000b1,39120000-0000-4000-8000-0000000000b9';
    const expiresAt = '2026-12-12T11:00:00Z';
    try {
      for (const family of ['', ...config.families.map(({ id }) => id)]) {
        for (const flag of [undefined, 'false', 'true']) {
          vi.resetModules();
          vi.stubEnv('WEB_VINEXT_FAMILY', family);
          vi.stubEnv('AI_BYOK_ENABLED', flag);
          vi.stubEnv('AI_BYOK_WORKSPACE_ALLOWLIST', allowlist);
          vi.stubEnv('AI_BYOK_ALLOWLIST_EXPIRES_AT', expiresAt);
          const { default: web } = await import('../../cloudflare.config');
          const { env } = web.worker;
          const label = `${family || 'unsplit'} ${flag}`;
          if (flag === 'true') {
            expect(env.AI_BYOK_WORKSPACE_ALLOWLIST, label).toEqual(
              expect.objectContaining({ type: 'text', value: allowlist })
            );
            expect(env.AI_BYOK_ALLOWLIST_EXPIRES_AT, label).toEqual(
              expect.objectContaining({ type: 'text', value: expiresAt })
            );
          } else {
            expect(env.AI_BYOK_WORKSPACE_ALLOWLIST, label).toBeFalsy();
            expect(env.AI_BYOK_ALLOWLIST_EXPIRES_AT, label).toBeFalsy();
          }
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('binds the platform provider admin on api-ops only under its flag', async () => {
    try {
      for (const family of ['', ...config.families.map(({ id }) => id)]) {
        for (const [adminFlag, byokFlag] of [
          [undefined, undefined],
          ['false', 'true'],
          ['true', 'false'],
          ['true', 'true'],
        ]) {
          vi.resetModules();
          vi.stubEnv('WEB_VINEXT_FAMILY', family);
          vi.stubEnv('ADMIN_AI_PROVIDERS_ENABLED', adminFlag);
          vi.stubEnv('AI_BYOK_ENABLED', byokFlag);
          const { default: web } = await import('../../cloudflare.config');
          const { env } = web.worker;
          const label = `${family || 'unsplit'} admin=${adminFlag} byok=${byokFlag}`;
          expect(env.ADMIN_AI_PROVIDERS_ENABLED, label).toEqual(
            expect.objectContaining({
              type: 'text',
              value: adminFlag === 'true' ? 'true' : 'false',
            })
          );
          if (adminFlag === 'true' && (!family || family === 'api-ops')) {
            expect(env.PLATFORM_PROVIDER_ADMIN, label).toEqual(
              expect.objectContaining({
                type: 'worker',
                worker: 'tuturuuu-workspace-secrets',
                exportName: 'PlatformProviderAdmin',
              })
            );
          } else {
            expect(env.PLATFORM_PROVIDER_ADMIN, label).toBeFalsy();
          }
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('binds Cron Control on api-core only', async () => {
    const workerEnv = async (family?: string) => {
      vi.resetModules();
      vi.stubEnv('WEB_VINEXT_FAMILY', family ?? '');
      const { default: config } = await import('../../cloudflare.config');
      vi.unstubAllEnvs();
      return (config as { worker: { env: Record<string, unknown> } }).worker
        .env;
    };
    expect((await workerEnv('api-core')).CRON_CONTROL).toMatchObject({
      type: 'worker',
      worker: 'tuturuuu-cron-control',
    });
    expect((await workerEnv()).CRON_CONTROL).toMatchObject({ type: 'worker' });
    for (const family of ['api-ops', 'public-auth', 'dashboard', 'web-rest']) {
      expect((await workerEnv(family)).CRON_CONTROL, family).toBeFalsy();
    }
  });

  it('binds the credits Hyperdrive on api-core only and only with an id', async () => {
    const id = '0123456789abcdef0123456789abcdef';
    const workerEnv = async (family: string, value?: string) => {
      vi.resetModules();
      vi.stubEnv('WEB_VINEXT_FAMILY', family);
      vi.stubEnv('CREDITS_HYPERDRIVE_ID', value);
      try {
        const { default: config } = await import('../../cloudflare.config');
        return (config as { worker: { env: Record<string, unknown> } }).worker
          .env;
      } finally {
        vi.unstubAllEnvs();
      }
    };
    for (const family of ['', ...config.families.map((entry) => entry.id)]) {
      for (const unset of [undefined, '', ' '])
        expect(
          (await workerEnv(family, unset)).CREDITS_HYPERDRIVE,
          family
        ).toBeFalsy();
      const bound = (await workerEnv(family, id)).CREDITS_HYPERDRIVE;
      if (!family || family === 'api-core')
        expect(bound).toEqual({ type: 'hyperdrive', id });
      else expect(bound, family).toBeFalsy();
    }
    for (const value of ['x', id.toUpperCase(), `${id}0`])
      await expect(workerEnv('api-core', value)).rejects.toThrow(
        'CREDITS_HYPERDRIVE_ID is not a Hyperdrive id'
      );
  });

  it('assigns the replay and live guard families on api-core only', async () => {
    const families = async (family?: string) => {
      vi.resetModules();
      vi.stubEnv('WEB_VINEXT_FAMILY', family ?? '');
      const { default: config } = await import('../../cloudflare.config');
      vi.unstubAllEnvs();
      const env = (config as { worker: { env: Record<string, unknown> } })
        .worker.env;
      return (env.ABUSE_GUARD_FAMILIES as { value: string }).value.split(',');
    };
    const base = ['proxy', 'ratelimit', 'integrity'];
    expect(await families('api-core')).toEqual([...base, 'replay', 'live']);
    expect(await families()).toEqual([...base, 'replay', 'live']);
    for (const { id } of config.families) {
      if (id === 'api-core') continue;
      expect(await families(id), id).toEqual(base);
    }
  });

  it('places the API families in a Gemini-supported region', async () => {
    const placement = async (family?: string) => {
      vi.resetModules();
      vi.stubEnv('WEB_VINEXT_FAMILY', family ?? '');
      const { default: config } = await import('../../cloudflare.config');
      vi.unstubAllEnvs();
      return (config as { worker: { placement?: unknown } }).worker.placement;
    };
    const singapore = { region: 'aws:ap-southeast-1' };
    expect(await placement()).toEqual(singapore);
    for (const { id, kind } of config.families) {
      const expected = kind === 'api' ? singapore : undefined;
      expect(await placement(id), id).toEqual(expected);
    }
  });

  it('keeps the localized sign-in and landing pages in public-auth', () => {
    const { keep } = planVinextPrune('public-auth');
    expect(keep).toContain('[locale]/(auth)/login/page.tsx');
    expect(keep).toContain('[locale]/(marketing)/(landing)/page.tsx');
    expect(keep.some((rel) => rel.includes('(marketing)/changelog'))).toBe(
      false
    );
  });

  it.each(['services', 'outsourcing'])(
    'builds %s in dashboard beside the workspace pages',
    (page) => {
      const entry = `[locale]/(marketing)/${page}/route.ts`;
      const dashboard = planVinextPrune('dashboard').keep;
      expect(dashboard).toContain(entry);
      expect(dashboard).toContain(
        '[locale]/(dashboard)/[wsId]/(dashboard)/page.tsx'
      );
      expect(planVinextPrune('web-rest').keep).not.toContain(entry);
    }
  );

  it('splits the workspace apps out of dashboard', () => {
    const dashboard = planVinextPrune('dashboard').keep;
    const apps = planVinextPrune('dashboard-apps').keep;
    for (const keep of [dashboard, apps]) {
      expect(keep).toContain('api/build-info/route.ts');
    }
    const app = (rel: string) =>
      /^\/\[locale\]\/\[wsId\]\/(tasks|whiteboards|mind|documents|calendar|habits|notes|inventory|epm)(\/|$)/.test(
        routePathFor(rel) ?? ''
      );
    expect(apps.filter((rel) => !PROBE_ENTRIES.includes(rel)).every(app)).toBe(
      true
    );
    expect(dashboard.some(app)).toBe(false);
    expect(dashboard).toContain(
      '[locale]/(dashboard)/[wsId]/(dashboard)/page.tsx'
    );
  });

  // vinext compiles every kept entry, so an entry that imports another
  // route entry (a page re-rendering a sibling page) needs both in one family.
  it('keeps every route entry that a kept entry imports', () => {
    const appSrc = path.join(DEFAULT_APP_DIR, 'src/app');
    const importPattern = /(?:from|import\()\s*['"]((?:\.|@\/)[^'"]+)['"]/g;
    for (const family of config.families.filter((f) => f.enabled)) {
      const { keep, remove } = planVinextPrune(family.id);
      const removed = new Set(remove.map((rel) => path.join(appSrc, rel)));
      for (const rel of keep) {
        const file = path.join(appSrc, rel);
        for (const [, spec] of readFileSync(file, 'utf8').matchAll(
          importPattern
        )) {
          const target = spec.startsWith('@/')
            ? path.join(DEFAULT_APP_DIR, 'src', spec.slice(2))
            : path.resolve(path.dirname(file), spec);
          const hit = ['', '.ts', '.tsx'].find((ext) =>
            removed.has(target + ext)
          );
          expect(hit, `${family.id}: ${rel} imports ${spec}`).toBeUndefined();
        }
      }
    }
  });
});
