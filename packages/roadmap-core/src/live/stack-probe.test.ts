import { describe, expect, it } from 'vitest';
import type { AppTechStack } from '../tech-stack.ts';
import {
  classifyStackBuildInfo,
  indexCommitLedger,
  probeStack,
  resetStackCanaryMemo,
  STACK_CANARY_URL,
  stackCanaryResponse,
  WEB_FAMILY_PROBES,
} from './stack-probe.ts';

const NOW = Date.parse('2026-12-16T07:00:00.000Z');
const SHA_MAIN = 'a'.repeat(40);
const SHA_LIVE = 'b'.repeat(40);
const SHA_OLD = 'c'.repeat(40);

describe('stack prober classification and cost fence', () => {
  const json = { 'content-type': 'application/json; charset=utf-8' };

  it('classifies Worker 200, 401/Access platform-known, gateway family, broken mounts and Vercel', () => {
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

    expect(
      classifyStackBuildInfo(
        307,
        new Headers({ server: 'cloudflare', 'x-gateway-family': 'web-rest' }),
        '',
        'slides',
        true
      )
    ).toMatchObject({ platform: 'unreachable', commit: null, status: 307 });

    expect(
      classifyStackBuildInfo(
        404,
        new Headers({ server: 'cloudflare', 'x-gateway-cache': 'MOUNT' }),
        'Not Found',
        'chat',
        true
      )
    ).toMatchObject({ platform: 'unreachable', commit: null, status: 404 });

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

  it('attributes only Rewise build information to its API Worker', () => {
    const headers = new Headers({ ...json, server: 'cloudflare' });
    const web = JSON.stringify({ appName: 'web', commitHash: SHA_MAIN });
    const rewise = JSON.stringify({ appName: 'rewise', commitHash: SHA_LIVE });
    expect(
      classifyStackBuildInfo(200, headers, rewise, 'rewise', false)
    ).toMatchObject({ platform: 'workers', commit: SHA_LIVE });
    expect(
      classifyStackBuildInfo(200, headers, web, 'rewise', false)
    ).toMatchObject({ platform: 'workers', commit: null, builtAt: null });
    headers.set('x-gateway-family', 'api-core');
    expect(
      classifyStackBuildInfo(200, headers, web, 'rewise', true)
    ).toMatchObject({ platform: 'unreachable', commit: null });
    expect(
      classifyStackBuildInfo(200, headers, rewise, 'rewise', true)
    ).toMatchObject({ platform: 'unreachable', commit: null });

    expect(
      classifyStackBuildInfo(
        404,
        new Headers({ server: 'cloudflare', 'x-gateway-family': 'web-rest' }),
        'Not Found',
        'rewise',
        true
      )
    ).toMatchObject({ platform: 'unreachable', commit: null, status: 404 });
  });

  it('deduplicates /worlds probes for worlds, mind and hive, and probes marketing at apex root', async () => {
    const stack: AppTechStack[] = [
      {
        id: 'worlds',
        status: 'held',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: 'nativeWorker',
          deployCli: 'cf',
          url: null,
        },
        targetUrl: 'https://tuturuuu.com/worlds',
      },
      {
        id: 'mind',
        status: 'held',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: null,
          deployCli: null,
          url: 'https://tuturuuu.com/worlds/mind',
        },
        targetUrl: 'https://tuturuuu.com/worlds/mind',
        servedByWorker: 'tuturuuu-worlds',
      },
      {
        id: 'hive',
        status: 'candidate',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: null,
          deployCli: null,
          url: 'https://tuturuuu.com/worlds/labs',
        },
        targetUrl: 'https://tuturuuu.com/worlds/labs',
        servedByWorker: 'tuturuuu-worlds',
      },
      {
        id: 'marketing',
        status: 'cutOver',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: 'nativeWorker',
          deployCli: 'cf',
          url: 'https://tuturuuu.com',
        },
        targetUrl: 'https://tuturuuu.com',
        publicOrigin: 'https://marketing.tuturuuu.com',
      },
      {
        id: 'mastermind',
        status: 'candidate',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: 'nativeWorker',
          deployCli: 'cf',
          url: 'https://mastermind.tuturuuu.com',
        },
        targetUrl: 'https://mastermind.tuturuuu.com',
      },
    ];
    const calls: { url: string; method?: string }[] = [];
    const res = await probeStack(stack, {
      fetcher: (async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method });
        if (url === 'https://tuturuuu.com/worlds/api/build-info') {
          return new Response(
            JSON.stringify({ appName: 'worlds', commitHash: SHA_MAIN }),
            { status: 200, headers: { ...json, server: 'cloudflare' } }
          );
        }
        if (url === 'https://tuturuuu.com/') {
          return new Response(null, {
            status: 200,
            headers: { server: 'cloudflare', 'x-gateway-cache': 'STALE' },
          });
        }
        if (url === 'https://marketing.tuturuuu.com/api/build-info') {
          return new Response(
            JSON.stringify({ appName: 'marketing', commitHash: SHA_LIVE }),
            { status: 200, headers: { ...json, server: 'cloudflare' } }
          );
        }
        if (url === 'https://mastermind.tuturuuu.com/api/build-info') {
          return new Response(null, {
            status: 302,
            headers: {
              server: 'cloudflare',
              location:
                'https://tuturuuuhq.cloudflareaccess.com/cdn-cgi/access/login/mastermind.tuturuuu.com',
            },
          });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
      now: NOW,
      source: 'runtime',
      main: { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
    });

    expect(
      calls.filter(
        (c) => c.url === 'https://tuturuuu.com/worlds/api/build-info'
      )
    ).toHaveLength(1);
    expect(calls.find((c) => c.url === 'https://tuturuuu.com/')?.method).toBe(
      'HEAD'
    );
    for (const id of ['worlds', 'mind', 'hive']) {
      expect(res.apps.find((a) => a.id === id)).toMatchObject({
        platform: 'workers',
        commit: SHA_MAIN,
        endpoint: 'target',
      });
    }
    expect(res.apps.find((a) => a.id === 'marketing')).toMatchObject({
      platform: 'workers',
      commit: SHA_LIVE,
      endpoint: 'target',
    });
    expect(res.apps.find((a) => a.id === 'mastermind')).toMatchObject({
      platform: 'workers',
      commit: null,
      endpoint: 'target',
    });
  });

  it("reads Web's commit, which Web's API gives only to a named client", async () => {
    const familyByUrl = new Map(
      WEB_FAMILY_PROBES.map((p) => [p.url, p.family])
    );
    const result = await probeStack(
      [
        {
          id: 'web',
          status: 'held',
          current: {
            framework: 'next',
            bundler: 'next',
            hosting: 'openNext',
            deployCli: null,
            url: 'https://tuturuuu.com',
          },
          targetUrl: 'https://tuturuuu.com',
        },
      ],
      {
        fetcher: (async (url: string, init?: RequestInit) => {
          const family = familyByUrl.get(url) ?? 'api-core';
          if (!new Headers(init?.headers).get('user-agent')) {
            return new Response(JSON.stringify({ error: 'Bad Request' }), {
              status: 400,
              headers: { ...json, server: 'cloudflare' },
            });
          }
          if (url.endsWith('/api/build-info')) {
            return new Response(
              JSON.stringify({ appName: 'web', commitHash: SHA_LIVE }),
              {
                status: 200,
                headers: {
                  ...json,
                  server: 'cloudflare',
                  'x-gateway-family': family,
                  'x-tuturuuu-build': SHA_LIVE,
                },
              }
            );
          }
          return new Response(null, {
            status:
              family === 'api-ops' ? 404 : family === 'public-auth' ? 200 : 307,
            headers: {
              server: 'cloudflare',
              'x-gateway-family': family,
              'x-tuturuuu-build': SHA_LIVE,
            },
          });
        }) as typeof fetch,
        now: NOW,
        source: 'runtime',
        main: null,
      }
    );
    expect(result.apps).toMatchObject([
      {
        id: 'web',
        platform: 'workers',
        commit: SHA_LIVE,
        endpoint: 'target',
      },
    ]);
    expect(result.apps[0]?.gatewayFamily).not.toBe('mixed');
    expect(result.apps[0]?.families).toHaveLength(6);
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

    expect(seen.some((c) => c.url.includes('/roadmap/'))).toBe(false);
    expect(seen).toHaveLength(4);
    expect(new Set(seen.map((c) => c.url)).size).toBe(seen.length);
    expect(seen.every((c) => c.redirect === 'manual')).toBe(true);
    expect(result.apps.find((a) => a.id === 'chat')).toMatchObject({
      platform: 'workers',
      commit: SHA_OLD,
      behindBy: 1,
      endpoint: 'origin',
      targetStatus: 404,
    });
    expect(result.apps.find((a) => a.id === 'roadmap')).toMatchObject({
      platform: 'workers',
      commit: SHA_MAIN,
      behindBy: 0,
      endpoint: 'self',
    });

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
