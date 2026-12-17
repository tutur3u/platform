import enMessages from '@tuturuuu/roadmap-core/messages/en.json';
import viMessages from '@tuturuuu/roadmap-core/messages/vi.json';
import {
  type AppTechStack,
  STACK_OBSERVATION_MAX_AGE_MS,
  STALE_COMMIT_LAG_MS,
  type StackObservation,
} from '@tuturuuu/roadmap-core/tech-stack.ts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PulseTechStack } from './pulse-tech-stack';

const NOW = Date.parse('2026-12-16T07:00:00.000Z');
const MAIN_SHA = 'a'.repeat(40);
const OLD_SHA = 'b'.repeat(40);

function keys(value: object): string[] {
  return Object.entries(value)
    .flatMap(([key, child]) =>
      child && typeof child === 'object'
        ? keys(child).map((sub) => `${key}.${sub}`)
        : [key]
    )
    .sort();
}

describe('PulseTechStack', () => {
  const baseApp = {
    id: 'roadmap',
    status: 'cutOver',
    current: {
      framework: 'start',
      bundler: 'vitePlusVoid',
      hosting: 'nativeWorker',
      deployCli: 'wrangler',
      url: 'https://tuturuuu.com/roadmap',
    },
    targetUrl: 'https://tuturuuu.com/roadmap',
  } satisfies AppTechStack;

  it('renders bilingual stack status, target routes, migration progress and config-only fallback', () => {
    const apps = [
      baseApp,
      { ...baseApp, id: 'held', status: 'held' },
      {
        id: 'mobile',
        status: 'outside',
        current: {
          framework: 'other',
          bundler: 'other',
          hosting: null,
          deployCli: null,
          url: null,
        },
      },
    ] satisfies AppTechStack[];
    const en = renderToStaticMarkup(
      <PulseTechStack lang="en" apps={apps} buildStack={null} now={NOW} />
    );
    const vi = renderToStaticMarkup(
      <PulseTechStack lang="vi" apps={apps} buildStack={null} now={NOW} />
    );
    expect(en).toContain('1 of 2 apps on TanStack Start + Cloudflare');
    expect(en).toContain('aria-valuenow="1"');
    expect(en).toContain('aria-valuemax="2"');
    expect(en).toContain('tuturuuu.com/roadmap');
    expect(en).toContain('Wrangler');
    expect(en).toContain('cf CLI');
    expect(en).toContain('Outside this migration');
    expect(en).toContain('Config only');
    expect(en.split('Native Cloudflare Worker · cf CLI').length - 1).toBe(1);
    expect(en).toContain('Migrating');
    expect(en).not.toContain('Mobile app');
    expect(vi).toContain('Đang chuyển đổi');
    expect(vi).toContain('Công nghệ ứng dụng');
    expect(vi).toContain('Đã chuyển đổi');
    expect(vi).toContain('Đang tạm giữ');
    expect(vi).toContain('Chỉ từ cấu hình');
  });

  it('broken variant: config cutOver with live Vercel renders as a disagreement', () => {
    const checkedAt = new Date(NOW - 12 * 60_000).toISOString();
    const runtime: StackObservation = {
      schema: 1,
      checkedAt,
      mode: 'probed',
      source: 'runtime',
      main: { sha: MAIN_SHA, at: new Date(NOW).toISOString() },
      apps: [
        {
          id: 'learn',
          platform: 'vercel',
          commit: MAIN_SHA,
          commitAt: new Date(NOW).toISOString(),
          builtAt: null,
          behindBy: 0,
          endpoint: 'target',
        },
      ],
    };
    const apps: AppTechStack[] = [
      {
        ...baseApp,
        id: 'learn',
        targetUrl: 'https://tuturuuu.com/learn',
      },
    ];
    const htmlEn = renderToStaticMarkup(
      <PulseTechStack
        lang="en"
        apps={apps}
        buildStack={null}
        runtimeStack={runtime}
        now={NOW}
      />
    );
    const htmlVi = renderToStaticMarkup(
      <PulseTechStack
        lang="vi"
        apps={apps}
        buildStack={null}
        runtimeStack={runtime}
        now={NOW}
      />
    );
    expect(htmlEn).toContain('Disagreement: config cut over, live Vercel');
    expect(htmlEn).toContain('1 Vercel');
    expect(htmlEn).toContain(`title="${checkedAt}"`);
    expect(htmlEn).toContain('Last verified');
    expect(htmlVi).toContain(
      'Bất đồng: cấu hình đã chuyển đổi, thực tế là Vercel'
    );
  });

  it('broken variant: stale observation older than the window renders as not verified', () => {
    const staleAt = new Date(
      NOW - STACK_OBSERVATION_MAX_AGE_MS - 60_000
    ).toISOString();
    const staleObs: StackObservation = {
      schema: 1,
      checkedAt: staleAt,
      mode: 'probed',
      source: 'build',
      main: { sha: MAIN_SHA, at: new Date(NOW).toISOString() },
      apps: [
        {
          id: 'roadmap',
          platform: 'workers',
          commit: MAIN_SHA,
          commitAt: new Date(NOW).toISOString(),
          builtAt: null,
          behindBy: 0,
          endpoint: 'target',
        },
      ],
    };
    const html = renderToStaticMarkup(
      <PulseTechStack
        lang="en"
        apps={[baseApp]}
        buildStack={staleObs}
        runtimeStack={null}
        now={NOW}
      />
    );
    expect(html).toContain('Observation stale · Not verified');
    expect(html).toContain(`title="${staleAt}"`);
    expect(html).toContain('Config only');
    expect(html).not.toContain('Live verified');
  });

  it('broken variant: live SHA lagging >24h is flagged, broken target mounts disagree, and slides/sheets/docs-app render', () => {
    const checkedAt = new Date(NOW - 5 * 60_000).toISOString();
    const runtime: StackObservation = {
      schema: 1,
      checkedAt,
      mode: 'probed',
      source: 'runtime',
      main: { sha: MAIN_SHA, at: new Date(NOW).toISOString() },
      apps: [
        {
          id: 'learn',
          platform: 'workers',
          commit: OLD_SHA,
          commitAt: new Date(
            NOW - STALE_COMMIT_LAG_MS - 86_400_000
          ).toISOString(),
          builtAt: null,
          behindBy: 502,
          endpoint: 'target',
        },
        {
          id: 'chat',
          platform: 'workers',
          commit: MAIN_SHA,
          commitAt: new Date(NOW).toISOString(),
          builtAt: null,
          behindBy: 0,
          endpoint: 'origin',
          targetStatus: 404,
        },
        {
          id: 'admin',
          platform: 'workers',
          commit: null,
          commitAt: null,
          builtAt: null,
          behindBy: null,
          endpoint: 'target',
        },
        {
          id: 'web',
          platform: 'workers',
          commit: MAIN_SHA,
          commitAt: new Date(NOW).toISOString(),
          builtAt: null,
          behindBy: 0,
          endpoint: 'target',
          gatewayFamily: 'api-core',
        },
        {
          id: 'slides',
          platform: 'unreachable',
          commit: null,
          commitAt: null,
          builtAt: null,
          behindBy: null,
          endpoint: 'none',
        },
        {
          id: 'sheets',
          platform: 'unreachable',
          commit: null,
          commitAt: null,
          builtAt: null,
          behindBy: null,
          endpoint: 'none',
        },
        {
          id: 'docs-app',
          platform: 'unreachable',
          commit: null,
          commitAt: null,
          builtAt: null,
          behindBy: null,
          endpoint: 'none',
        },
        {
          id: 'mind',
          platform: 'unreachable',
          commit: null,
          commitAt: null,
          builtAt: null,
          behindBy: null,
          endpoint: 'none',
        },
      ],
    };
    const apps: AppTechStack[] = [
      { ...baseApp, id: 'learn', targetUrl: 'https://tuturuuu.com/learn' },
      { ...baseApp, id: 'chat', targetUrl: 'https://tuturuuu.com/chat' },
      { ...baseApp, id: 'admin', targetUrl: 'https://tuturuuu.com/admin' },
      {
        ...baseApp,
        id: 'web',
        status: 'candidate',
        current: {
          framework: 'next',
          bundler: 'next',
          hosting: 'openNext',
          deployCli: 'cf',
          url: 'https://tuturuuu.com',
        },
        targetUrl: 'https://tuturuuu.com',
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
      },
      {
        id: 'sheets',
        status: 'candidate',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: null,
          deployCli: null,
          url: 'https://sheets.tuturuuu.com',
        },
        targetUrl: 'https://tuturuuu.com/sheets',
      },
      {
        id: 'docs-app',
        status: 'candidate',
        current: {
          framework: 'start',
          bundler: 'vitePlusVoid',
          hosting: null,
          deployCli: null,
          url: 'https://docs-app.tuturuuu.com',
        },
        targetUrl: 'https://tuturuuu.com/docs',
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
    ];
    const html = renderToStaticMarkup(
      <PulseTechStack
        lang="en"
        apps={apps}
        buildStack={null}
        runtimeStack={runtime}
        now={NOW}
      />
    );
    const htmlVi = renderToStaticMarkup(
      <PulseTechStack
        lang="vi"
        apps={apps}
        buildStack={null}
        runtimeStack={runtime}
        now={NOW}
      />
    );
    expect(html).not.toContain('0 Vercel');
    expect(html).toContain('Served by tuturuuu-worlds');
    expect(htmlVi).toContain('Phục vụ bởi tuturuuu-worlds');
    expect(html).toContain('Lagging &gt;24h');
    expect(html).toContain('502 behind main');
    expect(html).toContain('Disagreement: target route returned 404');
    expect(html).toContain('Commit unverified');
    expect(html).toContain('Gateway + OpenNext');
    expect(html).toContain('Slides');
    expect(html).toContain('Sheets');
    expect(html).toContain('Docs');
    expect(html).toContain('Unreachable');
  });

  it('renders mixed Web families with oldest SHA, lagging family names, and never Up to date with main', () => {
    const checkedAt = new Date(NOW - 5 * 60_000).toISOString();
    const runtime: StackObservation = {
      schema: 1,
      checkedAt,
      mode: 'probed',
      source: 'runtime',
      main: { sha: MAIN_SHA, at: new Date(NOW).toISOString() },
      apps: [
        {
          id: 'web',
          platform: 'workers',
          commit: OLD_SHA,
          commitAt: new Date(NOW - 3 * 3_600_000).toISOString(),
          builtAt: null,
          behindBy: 12,
          endpoint: 'target',
          gatewayFamily: 'mixed',
          families: [
            ...[
              'api-core',
              'api-ops',
              'dashboard',
              'dashboard-apps',
              'web-rest',
            ].map((family) => ({
              family,
              commit: MAIN_SHA,
              commitAt: new Date(NOW).toISOString(),
              builtAt: null,
              behindBy: 0,
            })),
            {
              family: 'public-auth',
              commit: OLD_SHA,
              commitAt: new Date(NOW - 3 * 3_600_000).toISOString(),
              builtAt: null,
              behindBy: 12,
            },
          ],
        },
      ],
    };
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
    const htmlEn = renderToStaticMarkup(
      <PulseTechStack
        lang="en"
        apps={[webApp]}
        buildStack={null}
        runtimeStack={runtime}
        now={NOW}
      />
    );
    const htmlVi = renderToStaticMarkup(
      <PulseTechStack
        lang="vi"
        apps={[webApp]}
        buildStack={null}
        runtimeStack={runtime}
        now={NOW}
      />
    );
    expect(htmlEn).toContain(OLD_SHA.slice(0, 7));
    expect(htmlEn).toContain('Mixed families');
    expect(htmlEn).toContain(`Behind: public-auth (${OLD_SHA.slice(0, 7)})`);
    expect(htmlEn).not.toContain('Up to date with main');
    expect(htmlVi).toContain('Phiên bản không đồng nhất');
    expect(htmlVi).toContain(`Chậm hơn: public-auth (${OLD_SHA.slice(0, 7)})`);
    expect(htmlVi).not.toContain('Đã cập nhật theo main');
  });

  it('keeps EN and VI techStack message keys identical', () => {
    expect(keys(enMessages.techStack)).toEqual(keys(viMessages.techStack));
  });
});
