import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import enMessages from '@tuturuuu/roadmap-core/messages/en.json';
import viMessages from '@tuturuuu/roadmap-core/messages/vi.json';
import {
  STACK_OBSERVATION_MAX_AGE_MS,
  type StackObservation,
} from '@tuturuuu/roadmap-core/tech-stack.ts';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReleaseTrain } from './pulse-activity';
import { productProgress } from './pulse-data';
import { productionVersion } from './pulse-production';
import { PulseSummary } from './pulse-summary';

const NOW = Date.parse('2026-12-16T17:00:00.000Z');
const MINUTE = 60_000;
const RUNTIME_SHA = 'a'.repeat(40);
const BUILD_SHA = 'b'.repeat(40);
const UNKNOWN = enMessages.pulseRoadmap.productionUnknown;

function stack(
  source: StackObservation['source'],
  ageMs: number,
  commit: string | null
): StackObservation {
  const entry = { commitAt: null, builtAt: null, behindBy: null };
  return {
    schema: 1,
    checkedAt: new Date(NOW - ageMs).toISOString(),
    mode: 'probed',
    source,
    main: null,
    apps: [
      // Another app's commit never stands in for Web's.
      {
        ...entry,
        id: 'learn',
        platform: 'workers',
        commit: 'c'.repeat(40),
        endpoint: 'target',
      },
      {
        ...entry,
        id: 'web',
        platform: commit ? 'workers' : 'unreachable',
        commit,
        endpoint: commit ? 'target' : 'none',
      },
    ],
  };
}

describe('productionVersion', () => {
  it('takes the newer probe, whichever side read it', () => {
    expect(
      productionVersion(
        stack('runtime', 10 * MINUTE, RUNTIME_SHA),
        NOW,
        stack('build', 40 * MINUTE, BUILD_SHA)
      )
    ).toEqual({
      sha: RUNTIME_SHA,
      checkedAt: new Date(NOW - 10 * MINUTE).toISOString(),
      ageMs: 10 * MINUTE,
      fresh: true,
    });
    expect(
      productionVersion(
        stack('runtime', 40 * MINUTE, RUNTIME_SHA),
        NOW,
        stack('build', 10 * MINUTE, BUILD_SHA)
      )?.sha
    ).toBe(BUILD_SHA);
  });

  it('returns the older commit with its age, not fresh, when the newer probe missed Web', () => {
    expect(
      productionVersion(
        stack('runtime', 5 * MINUTE, null),
        NOW,
        stack('build', 50 * MINUTE, BUILD_SHA)
      )
    ).toMatchObject({ sha: BUILD_SHA, ageMs: 50 * MINUTE, fresh: false });
  });

  it('is fresh up to the stack window and stale after it', () => {
    const at = (ageMs: number) =>
      productionVersion(stack('runtime', ageMs, RUNTIME_SHA), NOW, null);
    expect(at(STACK_OBSERVATION_MAX_AGE_MS)?.fresh).toBe(true);
    expect(at(STACK_OBSERVATION_MAX_AGE_MS + 1)).toMatchObject({
      sha: RUNTIME_SHA,
      fresh: false,
    });
  });

  it('is null when no probe read Web', () => {
    expect(productionVersion(null, NOW, null)).toBeNull();
    expect(
      productionVersion(
        stack('runtime', MINUTE, null),
        NOW,
        stack('build', MINUTE, null)
      )
    ).toBeNull();
  });
});

describe('the production badge', () => {
  const summary = (
    lang: 'en' | 'vi',
    production: ComponentProps<typeof PulseSummary>['production']
  ) =>
    renderToStaticMarkup(
      <PulseSummary
        t={lang === 'en' ? enMessages : viMessages}
        lang={lang}
        view={
          {
            totals: {
              live: 1,
              waiting_for_prod_sync: 0,
              in_progress: 0,
              waiting_for_merge: 0,
              planned: 0,
            },
          } as ComponentProps<typeof PulseSummary>['view']
        }
        snapshot={null}
        production={production}
        sampled={false}
        now={NOW}
      />
    );
  const checked = (ageMs: number) =>
    productionVersion(stack('runtime', ageMs, RUNTIME_SHA), NOW, null);

  it('links the commit, says when it was checked and marks it live', () => {
    const en = summary('en', checked(10 * MINUTE));
    expect(en).toContain(`/commit/${RUNTIME_SHA}"`);
    expect(en).toContain('aaaaaaa');
    expect(en).toMatch(/Last verified [^<]*10[^<]* ago/);
    expect(en).toContain('bg-dynamic-green');
    expect(en).toContain(enMessages.pulseRoadmap.production);
    expect(en).not.toContain(UNKNOWN);
    expect(summary('vi', checked(10 * MINUTE))).toMatch(
      /Xác minh lần cuối [^<]*10[^<]* trước/
    );
  });

  it('makes no live claim once the check is stale, keeping the commit and its age', () => {
    const stale = checked(STACK_OBSERVATION_MAX_AGE_MS + MINUTE);
    for (const [lang, messages] of [
      ['en', enMessages],
      ['vi', viMessages],
    ] as const) {
      const html = summary(lang, stale);
      expect(html).toContain('aaaaaaa');
      expect(html).toContain(`dateTime="${stale?.checkedAt}"`);
      expect(html).toContain(messages.pulseRoadmap.environments.production);
      expect(html).not.toContain(messages.pulseRoadmap.production);
      expect(html).not.toContain('bg-dynamic-green');
    }
  });

  it('says the version is not tracked when nothing was observed', () => {
    const en = summary('en', null);
    expect(en).toContain(UNKNOWN);
    expect(en).not.toContain('/commit/');
  });
});

it('marks only the live deployment in the release train', () => {
  const train = (buildAgeMs: number | null) =>
    renderToStaticMarkup(
      <ReleaseTrain
        copy={enMessages.pulseRoadmap}
        lang="en"
        snapshot={{
          commits7d: 0,
          commits7dPrev: 0,
          products: [],
          deploys: [RUNTIME_SHA, BUILD_SHA].map((sha, index) => ({
            env: 'production',
            sha,
            at: new Date(NOW - index * MINUTE).toISOString(),
            apps: 1,
          })),
          productionSha: null,
          generatedAt: new Date(NOW).toISOString(),
        }}
        production={
          buildAgeMs === null
            ? null
            : productionVersion(
                null,
                NOW,
                stack('build', buildAgeMs, BUILD_SHA)
              )
        }
      />
    )
      .split('<li')
      .slice(1);
  const live = `>${enMessages.pulseRoadmap.live}<`;
  expect(train(MINUTE).map((row) => row.includes(live))).toEqual([false, true]);
  for (const notLive of [null, STACK_OBSERVATION_MAX_AGE_MS + MINUTE])
    expect(train(notLive).some((row) => row.includes(live))).toBe(false);
});

describe('the roadmap page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** The page as a build that embedded `buildStack` serves it. */
  async function page(
    buildStack: StackObservation | null,
    runtimeStack: StackObservation | null
  ) {
    vi.resetModules();
    vi.stubGlobal('__ROADMAP_STACK_LIVE__', buildStack);
    vi.stubGlobal('__ROADMAP_BUILD_SHA__', 'd'.repeat(40));
    const { PulseRoadmap } = await import('./pulse-roadmap');
    // The page's tabs read the URL fragment through the router.
    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ['/'] }),
      routeTree: createRootRoute({
        component: () => (
          <PulseRoadmap
            lang="en"
            observation={runtimeStack ? { stack: runtimeStack } : null}
            now={NOW}
          />
        ),
      }),
    });
    await router.load();
    return renderToStaticMarkup(<RouterProvider router={router} />);
  }

  it("falls back to the build's probe before the first hourly refresh", async () => {
    const html = await page(stack('build', 10 * MINUTE, BUILD_SHA), null);
    expect(html).toContain(`/commit/${BUILD_SHA}"`);
    expect(html).not.toContain(UNKNOWN);
  });

  it("shows the hourly refresh's commit once it is newer", async () => {
    const html = await page(
      stack('build', 50 * MINUTE, BUILD_SHA),
      stack('runtime', 10 * MINUTE, RUNTIME_SHA)
    );
    expect(html).toContain(`/commit/${RUNTIME_SHA}"`);
    expect(html).not.toContain(UNKNOWN);
  });

  it('still says the version is not tracked when neither probe read Web', async () => {
    expect(await page(null, null)).toContain(UNKNOWN);
  });
});

describe('productProgress', () => {
  it('counts finished work apart from shipped work', () => {
    const item = (status: string, trackId = 'meet') => ({
      trackId,
      state: { status },
    });
    const view = {
      items: [
        item('live'),
        item('waiting_for_prod_sync'),
        item('waiting_for_merge'),
        item('in_progress'),
        item('planned'),
        item('live', 'tasks'),
      ],
    } as unknown as Parameters<typeof productProgress>[0];
    expect(productProgress(view, 'meet')).toEqual({
      shipped: 1,
      finished: 1,
      inProgress: 2,
      next: 1,
    });
  });
});
