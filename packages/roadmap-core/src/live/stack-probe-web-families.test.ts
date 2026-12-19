import { describe, expect, it } from 'vitest';
import {
  type AppTechStack,
  assessAppStack,
  selectStackObservation,
} from '../tech-stack.ts';
import {
  classifyWebFamilyProbe,
  indexCommitLedger,
  probeStack,
  WEB_FAMILY_PROBES,
} from './stack-probe.ts';

const NOW = Date.parse('2026-12-16T07:00:00.000Z');
const SHA_MAIN = 'a'.repeat(40);
const SHA_LIVE = 'b'.repeat(40);
const SHA_OLD = 'c'.repeat(40);
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

const WEB_APP: AppTechStack = {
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
};

describe('multi-family Web stack probing', () => {
  it('probes all 6 Web gateway families and reports oldest SHA and lagging families when mixed', async () => {
    const calledUrls: string[] = [];
    const familyHeaders: Record<string, { family: string; sha: string }> = {
      'https://tuturuuu.com/api/build-info': {
        family: 'api-core',
        sha: SHA_MAIN,
      },
      'https://tuturuuu.com/api/v1/infrastructure': {
        family: 'api-ops',
        sha: SHA_MAIN,
      },
      'https://tuturuuu.com/login': {
        family: 'public-auth',
        sha: SHA_OLD,
      },
      'https://tuturuuu.com/mira/api/build-info': {
        family: 'dashboard',
        sha: SHA_MAIN,
      },
      'https://tuturuuu.com/en/personal/tasks': {
        family: 'dashboard-apps',
        sha: SHA_MAIN,
      },
      'https://tuturuuu.com/en/cite': {
        family: 'web-rest',
        sha: SHA_MAIN,
      },
    };
    const ledger = indexCommitLedger(
      [
        { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
        { sha: SHA_LIVE, at: new Date(NOW - 3_600_000).toISOString() },
        { sha: SHA_OLD, at: new Date(NOW - 5 * 3_600_000).toISOString() },
      ],
      SHA_MAIN
    );
    const result = await probeStack([WEB_APP], {
      fetcher: (async (url: string) => {
        calledUrls.push(url);
        const hit = familyHeaders[url];
        if (!hit) return new Response('Not Found', { status: 404 });
        if (url.endsWith('/api/build-info')) {
          return new Response(
            JSON.stringify({ appName: 'web', commitHash: hit.sha }),
            {
              status: 200,
              headers: {
                ...JSON_HEADERS,
                server: 'cloudflare',
                'x-gateway-family': hit.family,
                'x-tuturuuu-build': hit.sha,
              },
            }
          );
        }
        return new Response(null, {
          status:
            hit.family === 'api-ops'
              ? 404
              : hit.family === 'public-auth'
                ? 200
                : 307,
          headers: {
            server: 'cloudflare',
            'x-gateway-family': hit.family,
            'x-tuturuuu-build': hit.sha,
          },
        });
      }) as typeof fetch,
      now: NOW,
      source: 'runtime',
      main: { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
      knownCommits: ledger,
    });

    expect(calledUrls.sort()).toEqual(Object.keys(familyHeaders).sort());
    const web = result.apps.find((a) => a.id === 'web');
    expect(web).toMatchObject({
      id: 'web',
      platform: 'workers',
      commit: SHA_OLD,
      behindBy: 2,
      endpoint: 'target',
      gatewayFamily: 'mixed',
    });
    expect(web?.families).toHaveLength(6);
    expect(
      web?.families?.find((f) => f.family === 'public-auth')
    ).toMatchObject({
      family: 'public-auth',
      commit: SHA_OLD,
      behindBy: 2,
    });
  });

  it('marks Web mixed and never reports behindBy=0 when a family fails, mismatches x-gateway-family, or has conflicting commit headers, and deduplicates a Web family URL that another app also targets', async () => {
    expect(
      classifyWebFamilyProbe(
        200,
        new Headers({
          ...JSON_HEADERS,
          server: 'cloudflare',
          'x-gateway-family': 'api-core',
          'x-tuturuuu-build': SHA_MAIN,
        }),
        JSON.stringify({ appName: 'web', commitHash: SHA_OLD }),
        'api-core'
      )
    ).toMatchObject({
      platform: 'workers',
      commit: null,
      gatewayFamily: 'api-core',
    });

    const calls: string[] = [];
    const familyByUrl = new Map(
      WEB_FAMILY_PROBES.map((p) => [p.url, p.family])
    );
    const res = await probeStack(
      [
        WEB_APP,
        {
          // Any app whose target collides with a Web family probe URL.
          id: 'web-collision',
          status: 'candidate',
          current: {
            framework: 'start',
            bundler: 'vitePlusVoid',
            hosting: null,
            deployCli: null,
            url: 'https://tuturuuu.com/mira',
          },
          targetUrl: 'https://tuturuuu.com/mira',
        },
      ],
      {
        fetcher: (async (url: string) => {
          calls.push(url);
          const family = familyByUrl.get(url);
          if (family === 'public-auth') {
            return new Response(null, {
              status: 200,
              headers: {
                server: 'cloudflare',
                'x-gateway-family': 'web-rest',
                'x-tuturuuu-build': SHA_MAIN,
              },
            });
          }
          if (url.endsWith('/api/build-info')) {
            return new Response(
              JSON.stringify({ appName: 'web', commitHash: SHA_MAIN }),
              {
                status: 200,
                headers: {
                  ...JSON_HEADERS,
                  server: 'cloudflare',
                  'x-gateway-family': family ?? 'dashboard',
                  'x-tuturuuu-build': SHA_MAIN,
                },
              }
            );
          }
          return new Response(null, {
            status: family === 'api-ops' ? 404 : 307,
            headers: {
              server: 'cloudflare',
              'x-gateway-family': family ?? 'web-rest',
              'x-tuturuuu-build': SHA_MAIN,
            },
          });
        }) as typeof fetch,
        now: NOW,
        source: 'runtime',
        main: { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
      }
    );

    expect(
      calls.filter((u) => u === 'https://tuturuuu.com/mira/api/build-info')
    ).toHaveLength(1);
    const web = res.apps.find((a) => a.id === 'web');
    expect(web).toMatchObject({
      platform: 'workers',
      commit: SHA_MAIN,
      behindBy: null,
      gatewayFamily: 'mixed',
    });
    expect(
      web?.families?.find((f) => f.family === 'public-auth')
    ).toMatchObject({
      family: 'public-auth',
      commit: null,
    });
  });

  it('enforces the shared concurrency bound across multi-family Web probes and staggered origin fallbacks', async () => {
    const familyByUrl = new Map(
      WEB_FAMILY_PROBES.map((p) => [p.url, p.family])
    );
    for (const limit of [1, 2, 3]) {
      let inFlight = 0;
      let peak = 0;
      await probeStack(
        [
          WEB_APP,
          {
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
        ],
        {
          fetcher: (async (url: string) => {
            inFlight += 1;
            if (inFlight > peak) peak = inFlight;
            // Staggered delays trigger origin fallbacks while Web family waiters are queued.
            const delayMs =
              url.includes('/learn/') || url.includes('/chat/') ? 2 : 12;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            inFlight -= 1;
            if (
              url === 'https://tuturuuu.com/learn/api/build-info' ||
              url === 'https://tuturuuu.com/chat/api/build-info'
            ) {
              return new Response('Not Found', {
                status: 404,
                headers: { server: 'cloudflare', 'x-gateway-cache': 'MOUNT' },
              });
            }
            const family = familyByUrl.get(url);
            if (url.endsWith('/api/build-info')) {
              return new Response(JSON.stringify({ commitHash: SHA_MAIN }), {
                status: 200,
                headers: {
                  ...JSON_HEADERS,
                  server: 'cloudflare',
                  ...(family
                    ? {
                        'x-gateway-family': family,
                        'x-tuturuuu-build': SHA_MAIN,
                      }
                    : {}),
                },
              });
            }
            return new Response(null, {
              status: family === 'api-ops' ? 404 : 200,
              headers: {
                server: 'cloudflare',
                'x-gateway-family': family ?? 'web-rest',
                'x-tuturuuu-build': SHA_MAIN,
              },
            });
          }) as typeof fetch,
          now: NOW,
          source: 'runtime',
          main: { sha: SHA_MAIN, at: new Date(NOW).toISOString() },
          concurrency: limit,
        }
      );
      expect(peak).toBeLessThanOrEqual(limit);
    }
  });

  it('normalizes behindBy=0 to null on incomplete Web observations even when main is absent', async () => {
    const familyByUrl = new Map(
      WEB_FAMILY_PROBES.map((p) => [p.url, p.family])
    );
    const ledger = indexCommitLedger(
      [{ sha: SHA_MAIN, at: new Date(NOW).toISOString() }],
      SHA_MAIN
    );
    const probed = await probeStack([WEB_APP], {
      fetcher: (async (url: string) => {
        const family = familyByUrl.get(url);
        if (family === 'public-auth') {
          return new Response('down', { status: 503 });
        }
        return new Response(
          url.endsWith('/api/build-info')
            ? JSON.stringify({ appName: 'web', commitHash: SHA_MAIN })
            : null,
          {
            status: family === 'api-ops' ? 404 : 200,
            headers: {
              ...(url.endsWith('/api/build-info') ? JSON_HEADERS : {}),
              server: 'cloudflare',
              'x-gateway-family': family ?? 'api-core',
              'x-tuturuuu-build': SHA_MAIN,
            },
          }
        );
      }) as typeof fetch,
      now: NOW,
      source: 'runtime',
      main: null,
      knownCommits: ledger,
    });
    expect(probed.apps[0]).toMatchObject({
      id: 'web',
      behindBy: null,
      gatewayFamily: 'mixed',
    });

    const assessed = assessAppStack(
      WEB_APP,
      selectStackObservation(null, probed, NOW)
    );
    expect(assessed.live).toMatchObject({
      kind: 'live_verified',
      behindMain: true,
      behindBy: null,
      mixedFamilies: true,
    });
  });
});
