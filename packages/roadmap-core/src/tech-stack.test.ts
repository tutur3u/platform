import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectTechStack } from './collect-tech-stack.ts';
import generatedLive from './generated/live.json' with { type: 'json' };
import { APP_NAMES } from './live/host-probe.ts';
import { probeStack, stackProbeTargets } from './live/stack-probe.ts';
import {
  type AppTechStack,
  assessAppStack,
  parseStackObservation,
  selectStackObservation,
  STACK_OBSERVATION_MAX_AGE_MS,
  STALE_COMMIT_LAG_MS,
  type StackObservation,
  stackSnapshotForBuild,
} from './tech-stack.ts';

const NOW = Date.parse('2026-12-16T07:00:00.000Z');
const SHA_MAIN = 'a'.repeat(40);
const SHA_LIVE = 'b'.repeat(40);
const SHA_OLD = 'c'.repeat(40);

describe('roadmap tech stack', () => {
  it('uses production routes, separates staging and holds, never infers Vercel from docs/vercel.json, and inventories non-web apps', () => {
    const root = mkdtempSync(join(tmpdir(), 'roadmap-tech-stack-'));
    const write = (name: string, body: unknown) => {
      mkdirSync(join(root, name, '..'), { recursive: true });
      writeFileSync(
        join(root, name),
        typeof body === 'string' ? body : JSON.stringify(body)
      );
    };
    const dual = {
      dependencies: { next: '*', '@tanstack/react-start': '*' },
      devDependencies: { 'vite-plus': '*', void: '*' },
      scripts: { build: 'vp build' },
    };
    try {
      write('apps/gateway/src/manifest.json', {
        routes: [{ origin: 'start', exact: ['/start'], prefix: ['/start/'] }],
      });
      // Stale doc inventory table must NEVER drive Vercel classification.
      write(
        'apps/docs/build/devops/tanstack-cloudflare-migration-inventory.mdx',
        '| start | Next.js | Vercel | notes |\n| next | Next.js | Vercel | notes |\n'
      );
      write('apps/next/package.json', dual);
      write('apps/next/vercel.json', { buildCommand: 'bun run build:legacy' });
      write(
        'apps/next/void.config.ts',
        "export default { target: 'cloudflare' };"
      );
      write('apps/next/wrangler.staging.jsonc', '{}');
      write(
        'tuturuuu.ci.ts',
        "export const productionPublicationPolicy = { next: { state: 'held' } };"
      );
      write('apps/start/package.json', dual);
      write(
        'apps/start/void.config.ts',
        "export default { target: 'cloudflare' };"
      );
      write('apps/vercel/package.json', { dependencies: { next: '*' } });
      write('apps/vercel/vercel.json', {});
      write('apps/open-next/package.json', {
        dependencies: { next: '*', '@opennextjs/cloudflare': '*' },
      });
      write('apps/open-next/wrangler.jsonc', '{}');
      write('apps/worker/cloudflare.config.ts', 'export default {};');
      write('apps/worker/package.json', {
        devDependencies: { 'vite-plus': '*' },
        scripts: { deploy: 'cf deploy --prebuilt' },
      });
      write('apps/legacy-worker/wrangler.toml', 'name = "legacy-worker"');
      write('apps/mobile/pubspec.yaml', 'name: mobile');
      write('apps/tanstack-web/package.json', dual);
      write('apps/tanstack-web/wrangler.jsonc', '{}');
      write('apps/shortener/package.json', dual);
      write(
        'apps/shortener/void.config.ts',
        "export default { target: 'cloudflare' };"
      );
      write('apps/rewise/package.json', dual);
      write(
        'apps/rewise/void.config.ts',
        "export default { target: 'cloudflare' };"
      );

      const apps = collectTechStack(root);
      const row = (id: string) => apps.find((app) => app.id === id);
      expect(apps).toHaveLength(12);
      expect(row('shortener')?.targetUrl).toBe('https://ttr.gg');
      // API-only: targets its own host, never Web's Mira page.
      expect(row('rewise')).toMatchObject({
        role: 'api',
        targetUrl: 'https://rewise.tuturuuu.com',
      });
      expect(row('shortener')?.role).toBeUndefined();
      expect(row('next')).toMatchObject({
        status: 'held',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: null,
          deployCli: null,
        },
      });
      expect(row('start')).toMatchObject({
        status: 'cutOver',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: 'nativeWorker',
          deployCli: null,
          url: 'https://tuturuuu.com/start',
        },
      });
      // Leftover vercel.json leaves config hosting unverified (null), never Vercel.
      expect(row('vercel')).toMatchObject({
        status: 'candidate',
        current: { framework: 'next', hosting: null },
      });
      expect(row('open-next')?.current).toMatchObject({
        framework: 'next',
        hosting: 'openNext',
        deployCli: 'wrangler',
      });
      expect(row('worker')).toMatchObject({
        status: 'outside',
        current: {
          framework: 'other',
          hosting: 'nativeWorker',
          deployCli: 'cf',
          url: null,
        },
      });
      // A nativeWorker with no deploy evidence stays null instead of guessing a CLI.
      expect(row('legacy-worker')?.current.deployCli).toBeNull();
      expect(row('mobile')?.status).toBe('outside');
      expect(row('tanstack-web')).toMatchObject({
        status: 'paused',
        current: { hosting: null, url: null },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('classifies repo targets, cf publishers, worlds consolidation, marketing, mastermind, cms-renderer, external, rewise and workspace-domains', () => {
    const repoRoot = join(import.meta.dirname, '../../..');
    const apps = collectTechStack(repoRoot);
    const byId = (id: string) => apps.find((a) => a.id === id);
    const targets = new Map(stackProbeTargets(apps).map((t) => [t.id, t]));

    // No stale Vercel platform claims in config or committed fallback snapshot.
    expect(
      (generatedLive.hosts as { platform: string }[]).some(
        (h) => h.platform === 'vercel'
      )
    ).toBe(false);

    // Real publish CLI detection from CI publisher registries & workflows.
    for (const id of [
      'roadmap',
      'learn',
      'calendar',
      'tasks',
      'chat',
      'slides',
      'sheets',
      'docs-app',
      'gateway',
      'mastermind',
      'marketing',
      'worlds',
    ]) {
      expect(byId(id)?.current.deployCli).toBe('cf');
    }
    expect(byId('web')?.current.hosting).toBe('openNext');
    expect(byId('web')?.current.deployCli).not.toBe('cf');
    expect(byId('meet')?.current.deployCli).not.toBe('cf');
    expect(byId('meet')?.current.deployCli).not.toBeNull();
    expect(byId('meet-realtime')?.current.deployCli).not.toBe('cf');
    expect(byId('meet-realtime')?.current.deployCli).not.toBeNull();
    expect(byId('colab')?.current.deployCli).not.toBe('cf');
    expect(byId('colab')?.current.deployCli).not.toBeNull();
    // Native workers without a non-dry-run publisher report null.
    expect(byId('workspace-domains')?.current.deployCli).toBeNull();

    // Canonical targets & probes.
    expect(byId('slides')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/slides',
      publicOrigin: 'https://slides.tuturuuu.com',
    });
    expect(byId('sheets')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/sheets',
      publicOrigin: 'https://sheets.tuturuuu.com',
    });
    expect(byId('docs-app')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/docs',
      publicOrigin: 'https://docs-app.tuturuuu.com',
    });
    expect(byId('external')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/external',
      publicOrigin: null,
    });
    expect(byId('external')?.current.url).not.toBe('https://tuturuuu.com');
    expect(targets.get('external')).toEqual({
      id: 'external',
      targetUrl: 'https://tuturuuu.com/external/api/build-info',
      originUrl: null,
      self: false,
    });
    expect(byId('marketing')).toMatchObject({
      status: 'cutOver',
      targetUrl: 'https://tuturuuu.com',
      publicOrigin: 'https://marketing.tuturuuu.com',
    });
    expect(targets.get('marketing')).toEqual({
      id: 'marketing',
      targetUrl: 'https://tuturuuu.com/',
      originUrl: 'https://marketing.tuturuuu.com/api/build-info',
      self: false,
    });
    expect(byId('mind')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/worlds/mind',
      publicOrigin: null,
      servedByWorker: 'tuturuuu-worlds',
    });
    expect(byId('hive')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/worlds/labs',
      publicOrigin: null,
      servedByWorker: 'tuturuuu-worlds',
    });
    expect(targets.get('mind')).toEqual({
      id: 'mind',
      targetUrl: 'https://tuturuuu.com/worlds/api/build-info',
      originUrl: null,
      self: false,
    });
    expect(targets.get('hive')).toEqual({
      id: 'hive',
      targetUrl: 'https://tuturuuu.com/worlds/api/build-info',
      originUrl: null,
      self: false,
    });
    expect(byId('mastermind')).toMatchObject({
      targetUrl: 'https://mastermind.tuturuuu.com',
    });
    expect(targets.get('mastermind')).toEqual({
      id: 'mastermind',
      targetUrl: 'https://mastermind.tuturuuu.com/api/build-info',
      originUrl: null,
      self: false,
    });
    expect(byId('cms-renderer')).toMatchObject({
      targetUrl: 'https://cms-renderer.tuturuuu.com',
    });
    expect(targets.get('cms-renderer')).toEqual({
      id: 'cms-renderer',
      targetUrl: 'https://cms-renderer.tuturuuu.com/api/build-info',
      originUrl: null,
      self: false,
    });
    // Rewise is an API-only native Worker on its own host: Mira is Web's
    // page at tuturuuu.com/mira, so the roadmap never probes Web's build-info
    // (tuturuuu.com/mira/api/build-info) as Rewise's.
    expect(byId('rewise')).toMatchObject({
      role: 'api',
      targetUrl: 'https://rewise.tuturuuu.com',
      publicOrigin: 'https://rewise.tuturuuu.com',
      current: {
        framework: 'start',
        bundler: 'vitePlusVoid',
        hosting: 'nativeWorker',
        deployCli: 'cf',
        url: 'https://rewise.tuturuuu.com',
      },
    });
    expect(targets.get('rewise')).toEqual({
      id: 'rewise',
      targetUrl: 'https://rewise.tuturuuu.com/api/build-info',
      originUrl: null,
      self: false,
    });
    expect(byId('workspace-domains')).toMatchObject({
      status: 'outside',
      current: { hosting: 'nativeWorker' },
    });
    expect(APP_NAMES['workspace-domains']).toBe('Workspace Domains');
  });
});

describe('live stack observation and assessment', () => {
  const cutOverApp: AppTechStack = {
    id: 'learn',
    status: 'cutOver',
    current: {
      framework: 'start',
      bundler: 'vitePlusVoid',
      hosting: 'nativeWorker',
      deployCli: 'cf',
      url: 'https://tuturuuu.com/learn',
    },
    targetUrl: 'https://tuturuuu.com/learn',
    publicOrigin: 'https://learn.tuturuuu.com',
  };

  const obs = (
    overrides: Partial<StackObservation> = {}
  ): StackObservation => ({
    schema: 1,
    checkedAt: new Date(NOW - 5 * 60_000).toISOString(),
    mode: 'probed',
    source: 'runtime',
    main: { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
    apps: [],
    ...overrides,
  });

  it('picks the fresher of build and runtime and marks stale observations as not verified', () => {
    const build = obs({
      source: 'build',
      checkedAt: new Date(NOW - 45 * 60_000).toISOString(),
    });
    const runtime = obs({
      source: 'runtime',
      checkedAt: new Date(NOW - 10 * 60_000).toISOString(),
    });
    const fresh = selectStackObservation(build, runtime, NOW);
    expect(fresh.kind).toBe('fresh');
    if (fresh.kind === 'fresh')
      expect(fresh.observation.source).toBe('runtime');

    // Broken variant: an observation older than the window is stale, so every
    // row must assess as config_only rather than live_verified.
    const expired = obs({
      checkedAt: new Date(NOW - STACK_OBSERVATION_MAX_AGE_MS - 1).toISOString(),
      apps: [
        {
          id: 'learn',
          platform: 'workers',
          commit: SHA_MAIN,
          commitAt: new Date(NOW).toISOString(),
          builtAt: new Date(NOW).toISOString(),
          behindBy: 0,
          endpoint: 'target',
        },
      ],
    });
    const staleState = selectStackObservation(expired, null, NOW);
    expect(staleState.kind).toBe('stale');
    expect(assessAppStack(cutOverApp, staleState).live.kind).toBe(
      'config_only'
    );

    // Rejects malformed or stale build files before embedding.
    expect(parseStackObservation({ schema: 2 }).mode).toBe('missing');
    expect(
      stackSnapshotForBuild(
        obs({ checkedAt: new Date(NOW - 2 * 3_600_000).toISOString() }),
        NOW
      )
    ).toBeNull();
  });

  it('broken variant: config cutOver with live Vercel or broken target mount reports disagreement', () => {
    const vercelState = selectStackObservation(
      null,
      obs({
        apps: [
          {
            id: 'learn',
            platform: 'vercel',
            commit: SHA_MAIN,
            commitAt: new Date(NOW).toISOString(),
            builtAt: null,
            behindBy: 0,
            endpoint: 'target',
          },
        ],
      }),
      NOW
    );
    const vercelRow = assessAppStack(cutOverApp, vercelState);
    expect(vercelRow.disagreements).toContain('config_cutover_live_vercel');

    const brokenMountState = selectStackObservation(
      null,
      obs({
        apps: [
          {
            id: 'learn',
            platform: 'workers',
            commit: SHA_MAIN,
            commitAt: new Date(NOW).toISOString(),
            builtAt: null,
            behindBy: 0,
            endpoint: 'origin',
            targetStatus: 404,
          },
        ],
      }),
      NOW
    );
    const brokenRow = assessAppStack(cutOverApp, brokenMountState);
    expect(brokenRow.disagreements).toContain('config_cutover_target_broken');
  });

  it('keeps endpoint=target and zero disagreements when an auth-gated cutOver target borrows commit from subdomain', async () => {
    const fetcher = (async (url: string) => {
      if (url === 'https://tuturuuu.com/learn/api/build-info') {
        return new Response('{"error":"Unauthorized"}', {
          status: 401,
          headers: {
            'content-type': 'application/json',
            server: 'cloudflare',
            'x-gateway-cache': 'MOUNT',
          },
        });
      }
      return new Response(JSON.stringify({ commitHash: SHA_MAIN }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          server: 'cloudflare',
        },
      });
    }) as typeof fetch;
    const probed = await probeStack([cutOverApp], {
      fetcher,
      now: NOW,
      source: 'runtime',
      main: { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
    });
    const state = selectStackObservation(null, probed, NOW);
    const row = assessAppStack(cutOverApp, state);
    expect(row.disagreements).toEqual([]);
    expect(row.live).toMatchObject({
      kind: 'live_verified',
      platform: 'workers',
      commit: SHA_MAIN,
      endpoint: 'target',
    });
  });

  it('broken variant: live SHA lagging >24h behind main is flagged while <=24h is not', () => {
    const state = selectStackObservation(
      null,
      obs({
        apps: [
          {
            id: 'learn',
            platform: 'workers',
            commit: SHA_OLD,
            commitAt: new Date(
              NOW - STALE_COMMIT_LAG_MS - 60_000
            ).toISOString(),
            builtAt: null,
            behindBy: 42,
            endpoint: 'target',
          },
        ],
      }),
      NOW
    );
    const staleRow = assessAppStack(cutOverApp, state);
    expect(staleRow.disagreements).toContain('commit_lag_over_24h');
    expect(staleRow.live.kind).toBe('live_verified');
    if (staleRow.live.kind === 'live_verified') {
      expect(staleRow.live.staleOver24h).toBe(true);
      expect(staleRow.live.behindBy).toBe(42);
    }

    const recentState = selectStackObservation(
      null,
      obs({
        apps: [
          {
            id: 'learn',
            platform: 'workers',
            commit: SHA_LIVE,
            commitAt: new Date(NOW - 2 * 3_600_000).toISOString(),
            builtAt: null,
            behindBy: 3,
            endpoint: 'target',
          },
        ],
      }),
      NOW
    );
    const recentRow = assessAppStack(cutOverApp, recentState);
    expect(recentRow.disagreements).not.toContain('commit_lag_over_24h');
    if (recentRow.live.kind === 'live_verified') {
      expect(recentRow.live.behindMain).toBe(true);
      expect(recentRow.live.staleOver24h).toBe(false);
    }
  });

  it('assesses mixed Web families from the oldest commit, flags >24h lag, and preserves families through parseStackObservation', () => {
    const webApp: AppTechStack = {
      id: 'web',
      status: 'candidate',
      current: {
        framework: 'next',
        bundler: 'next',
        hosting: 'openNext',
        deployCli: null,
        url: 'https://tuturuuu.com',
      },
      targetUrl: 'https://tuturuuu.com',
    };
    const oldAt = new Date(NOW - STALE_COMMIT_LAG_MS - 60_000).toISOString();
    const raw = obs({
      apps: [
        {
          id: 'web',
          platform: 'workers',
          commit: SHA_MAIN,
          commitAt: new Date(NOW).toISOString(),
          builtAt: null,
          behindBy: 0,
          endpoint: 'target',
          gatewayFamily: 'mixed',
          families: [
            {
              family: 'api-core',
              commit: SHA_MAIN,
              commitAt: new Date(NOW).toISOString(),
              builtAt: null,
              behindBy: 0,
            },
            {
              family: 'public-auth',
              commit: SHA_OLD,
              commitAt: oldAt,
              builtAt: null,
              behindBy: 18,
            },
          ],
        },
      ],
    });
    const parsed = parseStackObservation(raw);
    expect(parsed.apps[0]?.families).toHaveLength(2);
    const state = selectStackObservation(null, parsed, NOW);
    const row = assessAppStack(webApp, state);
    expect(row.disagreements).toContain('commit_lag_over_24h');
    expect(row.live).toMatchObject({
      kind: 'live_verified',
      commit: SHA_OLD,
      behindBy: 18,
      behindMain: true,
      staleOver24h: true,
      mixedFamilies: true,
    });
    if (row.live.kind === 'live_verified') {
      expect(row.live.laggingFamilies.map((f) => f.family)).toEqual([
        'api-ops',
        'public-auth',
        'dashboard',
        'dashboard-apps',
        'web-rest',
      ]);
    }
  });

  it('never reports Web as up to date when expected families are missing, all null, or legacy-only', () => {
    const webApp: AppTechStack = {
      id: 'web',
      status: 'candidate',
      current: {
        framework: 'next',
        bundler: 'next',
        hosting: 'openNext',
        deployCli: null,
        url: 'https://tuturuuu.com',
      },
      targetUrl: 'https://tuturuuu.com',
    };
    const nowIso = new Date(NOW).toISOString();

    // 1. Only 5 of 6 expected families current (public-auth missing).
    const fiveOnly = assessAppStack(
      webApp,
      selectStackObservation(
        null,
        obs({
          apps: [
            {
              id: 'web',
              platform: 'workers',
              commit: SHA_MAIN,
              commitAt: nowIso,
              builtAt: null,
              behindBy: 0,
              endpoint: 'target',
              gatewayFamily: 'api-core',
              families: [
                'api-core',
                'api-ops',
                'dashboard',
                'dashboard-apps',
                'web-rest',
              ].map((family) => ({
                family,
                commit: SHA_MAIN,
                commitAt: nowIso,
                builtAt: null,
                behindBy: 0,
              })),
            },
          ],
        }),
        NOW
      )
    );
    expect(fiveOnly.live).toMatchObject({
      kind: 'live_verified',
      behindMain: true,
      behindBy: null,
      mixedFamilies: true,
    });
    if (fiveOnly.live.kind === 'live_verified') {
      expect(fiveOnly.live.laggingFamilies.map((f) => f.family)).toEqual([
        'public-auth',
      ]);
    }

    // 2. All 6 families unverified (commit: null) must not fall back to entry.commit.
    const allNull = assessAppStack(
      webApp,
      selectStackObservation(
        null,
        obs({
          apps: [
            {
              id: 'web',
              platform: 'workers',
              commit: SHA_MAIN,
              commitAt: nowIso,
              builtAt: null,
              behindBy: 0,
              endpoint: 'target',
              gatewayFamily: 'api-core',
              families: [
                'api-core',
                'api-ops',
                'public-auth',
                'dashboard',
                'dashboard-apps',
                'web-rest',
              ].map((family) => ({
                family,
                commit: null,
                commitAt: null,
                builtAt: null,
                behindBy: null,
              })),
            },
          ],
        }),
        NOW
      )
    );
    expect(allNull.live).toMatchObject({
      kind: 'live_verified',
      commit: null,
      behindMain: true,
      behindBy: null,
    });

    // 3. Legacy snapshot with no families array must not claim Web is up to date.
    const legacy = assessAppStack(
      webApp,
      selectStackObservation(
        null,
        obs({
          apps: [
            {
              id: 'web',
              platform: 'workers',
              commit: SHA_MAIN,
              commitAt: nowIso,
              builtAt: null,
              behindBy: 0,
              endpoint: 'target',
              gatewayFamily: 'api-core',
            },
          ],
        }),
        NOW
      )
    );
    expect(legacy.live).toMatchObject({
      kind: 'live_verified',
      behindMain: true,
      behindBy: null,
      mixedFamilies: true,
    });
  });
});
