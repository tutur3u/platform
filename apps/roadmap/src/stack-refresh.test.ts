import type { AppTechStack } from '@tuturuuu/roadmap-core/tech-stack.ts';
import { MAX_STACK_PROBE_URLS } from '@tuturuuu/roadmap-core/live/stack-probe.ts';
import { describe, expect, it } from 'vitest';
import { reserveRefresh } from './activity-fence.ts';
import { observeStackLive } from './stack-refresh.ts';

const NOW = Date.parse('2026-12-16T07:17:00.000Z');
const MAIN_SHA = 'a'.repeat(40);
const OLD_SHA = 'b'.repeat(40);
const ANCIENT_SHA = 'c'.repeat(40);

describe('runtime stack refresh cost fence', () => {
  it('stays bounded, skips self-fetch, makes zero GitHub calls and honors the stop switch', async () => {
    expect(reserveRefresh(false, NOW, NOW)).toBeNull();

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
        id: 'storefront',
        status: 'candidate',
        current: {
          framework: 'next',
          bundler: 'next',
          hosting: null,
          deployCli: null,
          url: 'https://store.tuturuuu.com',
        },
        targetUrl: 'https://tuturuuu.com/storefront',
        publicOrigin: 'https://store.tuturuuu.com',
      },
    ];

    const seen: string[] = [];
    const fetcher = (async (url: string) => {
      seen.push(url);
      if (url === 'https://tuturuuu.com/learn/api/build-info') {
        return new Response(JSON.stringify({ commitHash: OLD_SHA }), {
          status: 200,
          headers: { 'content-type': 'application/json', server: 'cloudflare' },
        });
      }
      if (url === 'https://store.tuturuuu.com/api/build-info') {
        return new Response(JSON.stringify({ commitHash: ANCIENT_SHA }), {
          status: 200,
          headers: { 'content-type': 'application/json', server: 'cloudflare' },
        });
      }
      return new Response('Not Found', {
        status: 404,
        headers: { server: 'cloudflare' },
      });
    }) as typeof fetch;

    const observation = await observeStackLive({
      now: NOW,
      main: { sha: MAIN_SHA, at: new Date(NOW).toISOString() },
      ledgerFacts: [
        { sha: MAIN_SHA, at: new Date(NOW).toISOString() },
        { sha: OLD_SHA, at: new Date(NOW - 48 * 3_600_000).toISOString() },
      ],
      ledgerHead: MAIN_SHA,
      buildStack: {
        schema: 1,
        checkedAt: new Date(NOW - 3_600_000).toISOString(),
        mode: 'probed',
        source: 'build',
        main: { sha: MAIN_SHA, at: new Date(NOW).toISOString() },
        apps: [
          {
            id: 'storefront',
            platform: 'workers',
            commit: ANCIENT_SHA,
            commitAt: '2026-11-12T10:03:25.000Z',
            builtAt: '2026-11-12T10:03:25.000Z',
            behindBy: 6600,
            endpoint: 'origin',
          },
        ],
      },
      apps,
      selfCommit: MAIN_SHA,
      selfBuiltAt: new Date(NOW - 10 * 60_000).toISOString(),
      fetcher,
    });

    expect(observation.source).toBe('runtime');
    expect(seen.length).toBeLessThanOrEqual(MAX_STACK_PROBE_URLS);
    expect(new Set(seen).size).toBe(seen.length);
    expect(
      seen.every((url) => new URL(url).hostname !== 'api.github.com')
    ).toBe(true);
    expect(seen.every((url) => !url.includes('/roadmap/'))).toBe(true);

    const learn = observation.apps.find((a) => a.id === 'learn');
    expect(learn?.behindBy).toBe(1);
    expect(learn?.platform).toBe('workers');
    const store = observation.apps.find((a) => a.id === 'storefront');
    expect(store?.commitAt).toBe('2026-11-12T10:03:25.000Z');
  });
});
