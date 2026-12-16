import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectTechStack } from './collect-tech-stack.ts';
import {
  classifyStackBuildInfo,
  indexCommitLedger,
  probeStack,
  resetStackCanaryMemo,
  STACK_CANARY_URL,
  stackCanaryResponse,
} from './live/stack-probe.ts';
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
      expect(row('rewise')?.targetUrl).toBe('https://tuturuuu.com/mira');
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
          deployCli: 'wrangler',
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
      expect(row('legacy-worker')?.current.deployCli).toBe('wrangler');
      expect(row('mobile')?.status).toBe('outside');
      expect(row('tanstack-web')).toMatchObject({
        status: 'paused',
        current: { hosting: null, url: null },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('includes slides, sheets, docs-app and classifies web as openNext in the repository', () => {
    const repoRoot = join(import.meta.dirname, '../../..');
    const apps = collectTechStack(repoRoot);
    expect(apps.some((a) => a.current.hosting === 'vercel')).toBe(false);
    expect(apps.find((a) => a.id === 'slides')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/slides',
      publicOrigin: 'https://slides.tuturuuu.com',
    });
    expect(apps.find((a) => a.id === 'sheets')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/sheets',
      publicOrigin: 'https://sheets.tuturuuu.com',
    });
    expect(apps.find((a) => a.id === 'docs-app')).toMatchObject({
      targetUrl: 'https://tuturuuu.com/docs',
      publicOrigin: 'https://docs-app.tuturuuu.com',
    });
    expect(apps.find((a) => a.id === 'web')?.current.hosting).toBe('openNext');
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
});

describe('stack prober classification and cost fence', () => {
  const json = { 'content-type': 'application/json; charset=utf-8' };

  it('classifies Worker 200, 401/Access platform-known, gateway family, broken mounts and Vercel', () => {
    // Web via gateway OpenNext family
    expect(
      classifyStackBuildInfo(
        200,
        new Headers({
          ...json,
          server: 'cloudflare',
          'x-gateway-family': 'api-core',
        }),
        JSON.stringify({ commitHash: SHA_MAIN }),
        'web',
        true
      )
    ).toMatchObject({
      platform: 'workers',
      commit: SHA_MAIN,
      gatewayFamily: 'api-core',
    });

    // Unmounted apex path answered by Web's gateway family is unreachable for the satellite
    expect(
      classifyStackBuildInfo(
        307,
        new Headers({ server: 'cloudflare', 'x-gateway-family': 'web-rest' }),
        '',
        'slides',
        true
      )
    ).toMatchObject({ platform: 'unreachable', commit: null, status: 307 });

    // Broken gateway mount returning 404 (chat/cms)
    expect(
      classifyStackBuildInfo(
        404,
        new Headers({ server: 'cloudflare', 'x-gateway-cache': 'MOUNT' }),
        'Not Found',
        'chat',
        true
      )
    ).toMatchObject({ platform: 'unreachable', commit: null, status: 404 });

    // Auth-gated 401 Worker (admin/contacts/lettin) -> platform known, commit unverified
    expect(
      classifyStackBuildInfo(
        401,
        new Headers({
          ...json,
          server: 'cloudflare',
          'x-tuturuuu-guard-reason': 'app-session-unauthenticated',
        }),
        '{"error":"Unauthorized"}',
        'contacts',
        true
      )
    ).toMatchObject({ platform: 'workers', commit: null });

    // Cloudflare Access 302 (mastermind) -> platform known, commit unverified
    expect(
      classifyStackBuildInfo(
        302,
        new Headers({
          server: 'cloudflare',
          location:
            'https://tuturuuuhq.cloudflareaccess.com/cdn-cgi/access/login/mastermind.tuturuuu.com',
        }),
        '',
        'mastermind',
        false
      )
    ).toMatchObject({ platform: 'workers', commit: null });

    // Vercel response
    expect(
      classifyStackBuildInfo(
        200,
        new Headers({ ...json, 'x-vercel-id': 'sin1::abc' }),
        JSON.stringify({ commitHash: SHA_LIVE }),
        'learn',
        true
      )
    ).toMatchObject({ platform: 'vercel', commit: SHA_LIVE });
  });

  it('enforces one request per URL, hard URL cap, manual redirects, no retries, and no self-fetch', async () => {
    const apps: AppTechStack[] = [
      {
        id: 'roadmap',
        status: 'cutOver',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: 'nativeWorker',
          deployCli: 'cf',
          url: 'https://tuturuuu.com/roadmap',
        },
        targetUrl: 'https://tuturuuu.com/roadmap',
      },
      {
        id: 'chat',
        status: 'cutOver',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: 'nativeWorker',
          deployCli: 'cf',
          url: 'https://tuturuuu.com/chat',
        },
        targetUrl: 'https://tuturuuu.com/chat',
        publicOrigin: 'https://chat.tuturuuu.com',
      },
      {
        id: 'slides',
        status: 'candidate',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: null,
          deployCli: null,
          url: 'https://slides.tuturuuu.com',
        },
        targetUrl: 'https://tuturuuu.com/slides',
        publicOrigin: 'https://slides.tuturuuu.com',
      },
    ];
    const seen: { url: string; redirect?: RequestRedirect }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen.push({ url, redirect: init?.redirect });
      if (url === 'https://tuturuuu.com/chat/api/build-info') {
        return new Response('Not Found', {
          status: 404,
          headers: { server: 'cloudflare', 'x-gateway-cache': 'MOUNT' },
        });
      }
      if (url === 'https://chat.tuturuuu.com/api/build-info') {
        return new Response(JSON.stringify({ commitHash: SHA_OLD }), {
          status: 200,
          headers: { ...json, server: 'cloudflare' },
        });
      }
      throw new Error('network down');
    }) as typeof fetch;

    const ledger = indexCommitLedger(
      [
        { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
        { sha: SHA_OLD, at: new Date(NOW - 3 * 86_400_000).toISOString() },
      ],
      SHA_MAIN
    );
    const result = await probeStack(apps, {
      fetcher,
      now: NOW,
      source: 'runtime',
      main: { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
      selfCommit: SHA_MAIN,
      skipSelfFetch: true,
      knownCommits: ledger,
    });

    // Never self-fetches roadmap; every URL probed at most once with manual redirects.
    expect(seen.some((c) => c.url.includes('/roadmap/'))).toBe(false);
    expect(seen).toHaveLength(4);
    expect(new Set(seen.map((c) => c.url)).size).toBe(seen.length);
    expect(seen.every((c) => c.redirect === 'manual')).toBe(true);

    const chat = result.apps.find((a) => a.id === 'chat');
    expect(chat).toMatchObject({
      platform: 'workers',
      commit: SHA_OLD,
      behindBy: 1,
      endpoint: 'origin',
      targetStatus: 404,
    });
    const roadmap = result.apps.find((a) => a.id === 'roadmap');
    expect(roadmap).toMatchObject({
      platform: 'workers',
      commit: SHA_MAIN,
      behindBy: 0,
      endpoint: 'self',
    });

    // Hard URL cap stops probing once maxUrls is reached.
    const cappedSeen: string[] = [];
    await probeStack(apps, {
      fetcher: (async (url: string) => {
        cappedSeen.push(url);
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch,
      now: NOW,
      source: 'runtime',
      main: null,
      skipSelfFetch: true,
      maxUrls: 2,
    });
    expect(cappedSeen).toHaveLength(2);
  });

  it('canary probes one URL per 60s and returns 502 if same-zone fetch lands on Vercel', async () => {
    resetStackCanaryMemo();
    let calls = 0;
    const workerFetch = (async (url: string) => {
      calls += 1;
      expect(url).toBe(STACK_CANARY_URL);
      return new Response(JSON.stringify({ commitHash: SHA_MAIN }), {
        status: 200,
        headers: { ...json, server: 'cloudflare' },
      });
    }) as typeof fetch;
    const first = await stackCanaryResponse('GET', workerFetch, NOW);
    const second = await stackCanaryResponse('GET', workerFetch, NOW + 10_000);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(calls).toBe(1);

    resetStackCanaryMemo();
    let attempts = 0;
    const transientFetch = (async () => {
      attempts += 1;
      return attempts === 1
        ? new Response('{}', {
            status: 200,
            headers: { ...json, 'x-vercel-id': 'hkg1::1' },
          })
        : new Response(JSON.stringify({ commitHash: SHA_MAIN }), {
            status: 200,
            headers: { ...json, server: 'cloudflare' },
          });
    }) as typeof fetch;
    const failed = await stackCanaryResponse('GET', transientFetch, NOW);
    expect(failed.status).toBe(502);
    expect(((await failed.json()) as { platform: string }).platform).toBe(
      'vercel'
    );
    // Transient 502 is not pinned for 60s, so the next check recovers immediately.
    const recovered = await stackCanaryResponse(
      'GET',
      transientFetch,
      NOW + 1_000
    );
    expect(recovered.status).toBe(200);
    expect(attempts).toBe(2);
    resetStackCanaryMemo();
  });
});
