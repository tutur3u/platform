import { expect, it } from 'vitest';
import { isSatelliteProduction, PROJECTS } from './projects';
import {
  BUILD_INFO_ORIGINS,
  SHORTENER_CF_ACCOUNT_ID,
  verifySatelliteReadback,
} from './satellite-readback';
import type { Deployment } from './types';
import { opaqueRedirect, workerdFetch } from './workerd-fetch-test-support';

const sha = 'a'.repeat(40);
const providerDeploymentId = '10000000-0000-4000-8000-000000000000';
const versionId = '20000000-0000-4000-8000-000000000000';

function readback({
  app = 'chat',
  account = 'a'.repeat(32),
  expectedToken = 'synthetic-read-token',
  buildInfoOrigin = `https://${app}.tuturuuu.com`,
  activeId = providerDeploymentId,
  publicSha = sha,
  move = false,
}: {
  app?: string;
  account?: string;
  expectedToken?: string;
  buildInfoOrigin?: string;
  activeId?: string;
  publicSha?: string;
  move?: boolean;
} = {}) {
  let reads = 0;
  return async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = String(input);
    if (url === `${buildInfoOrigin}/api/build-info`) {
      expect(options?.headers).toBeUndefined();
      return Response.json({ commitHash: publicSha });
    }
    expect(url).toContain(
      `/accounts/${account}/workers/scripts/tuturuuu-${app}/`
    );
    expect((options?.headers as Record<string, string>)?.authorization).toBe(
      `Bearer ${expectedToken}`
    );
    let result;
    if (url.endsWith('/deployments')) {
      const id = move && ++reads > 1 ? 'foreign' : activeId;
      result = {
        deployments: [
          { id, versions: [{ version_id: versionId, percentage: 100 }] },
        ],
      };
    } else {
      expect(url.endsWith('/versions/' + versionId)).toBe(true);
      result = { id: versionId, annotations: { 'workers/message': sha } };
    }
    return Response.json({ success: true, result });
  };
}

const request = {
  app: 'chat',
  account: 'a'.repeat(32),
  token: 'synthetic-read-token',
  deployment: {
    status: 'unknown',
    sha,
    satelliteWrites: [{ baselineVersion: versionId }],
  } as Deployment,
  providerDeploymentId,
};

it('confirms the exact active deployment, version and public build', async () => {
  expect(
    await verifySatelliteReadback({
      ...request,
      outcome: 'succeeded',
      fetcher: readback(),
    })
  ).toEqual({ providerDeploymentId, versionId });
});

it('verifies storefront and rewise on their canonical origins with the primary account', async () => {
  for (const [app, buildInfoOrigin] of [
    ['storefront', 'https://store.tuturuuu.com'],
    ['rewise', 'https://rewise.tuturuuu.com'],
  ] as const) {
    expect(
      await verifySatelliteReadback({
        ...request,
        app,
        outcome: 'succeeded',
        fetcher: readback({ app, buildInfoOrigin }),
      })
    ).toEqual({ providerDeploymentId, versionId });
  }
});

it('routes shortener readback to its dedicated account and token and fails closed when unbound', async () => {
  const shortenerToken = 'synthetic-shortener-read-token';
  expect(
    await verifySatelliteReadback({
      ...request,
      app: 'shortener',
      shortenerToken,
      outcome: 'succeeded',
      fetcher: readback({
        app: 'shortener',
        account: SHORTENER_CF_ACCOUNT_ID,
        expectedToken: shortenerToken,
        buildInfoOrigin: 'https://ttr.gg',
      }),
    })
  ).toEqual({ providerDeploymentId, versionId });

  let called = false;
  expect(
    await verifySatelliteReadback({
      ...request,
      app: 'shortener',
      outcome: 'succeeded',
      fetcher: async () => {
        called = true;
        return Response.json({ success: true });
      },
    })
  ).toBeUndefined();
  expect(called).toBe(false);
});

it('refuses foreign IDs, mismatched public builds and changing assignments', async () => {
  for (const options of [
    { activeId: 'foreign' },
    { publicSha: 'b'.repeat(40) },
    { move: true },
  ]) {
    expect(
      await verifySatelliteReadback({
        ...request,
        outcome: 'succeeded',
        fetcher: readback(options),
      })
    ).toBeUndefined();
  }
});

it('runs under the Workers runtime fetch, which rejects redirect error', async () => {
  const fetcher = workerdFetch(readback());
  expect(
    await verifySatelliteReadback({ ...request, outcome: 'succeeded', fetcher })
  ).toEqual({ providerDeploymentId, versionId });
  expect(new Set(fetcher.redirectModes)).toEqual(new Set(['manual']));
});

it('refuses a redirect from the provider or the public build', async () => {
  const inner = readback();
  for (const redirectWhen of [
    (url: string) => url.endsWith('/deployments'),
    (url: string) => url.includes('/versions/'),
    (url: string) => url.endsWith('/api/build-info'),
  ]) {
    for (const answer of [
      () => new Response(null, { status: 302, headers: { location: '/x' } }),
      opaqueRedirect,
    ]) {
      const fetcher = workerdFetch(async (input, init) =>
        redirectWhen(String(input)) ? answer() : inner(input, init)
      );
      expect(
        await verifySatelliteReadback({
          ...request,
          outcome: 'succeeded',
          fetcher,
        })
      ).toBeUndefined();
    }
  }
});

it('verifies all six newer satellites on their canonical origins and resolves workspace failed baseline without build-info', async () => {
  for (const [app, buildInfoOrigin] of [
    ['docs-app', 'https://tuturuuu.com/docs'],
    ['external', 'https://tuturuuu.com/external'],
    ['marketing', 'https://marketing.tuturuuu.com'],
    ['sheets', 'https://tuturuuu.com/sheets'],
    ['slides', 'https://tuturuuu.com/slides'],
    ['workspace', 'https://workspace.tuturuuu.com'],
  ] as const) {
    expect(BUILD_INFO_ORIGINS[app]).toBe(buildInfoOrigin);
    expect(
      await verifySatelliteReadback({
        ...request,
        app,
        outcome: 'succeeded',
        fetcher: readback({ app, buildInfoOrigin }),
      })
    ).toEqual({ providerDeploymentId, versionId });
  }

  // Failed outcome checks exact baselineVersion without fetching public build-info.
  let buildInfoFetched = false;
  const baselineVersion = '2f109303-0000-4000-8000-000000000000';
  const candidateVersion = '2b01ba03-0000-4000-8000-000000000000';
  const workspaceFailFetch =
    (activeVersionId: string) => async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/build-info')) {
        buildInfoFetched = true;
        return Response.json({ commitHash: sha });
      }
      if (url.endsWith('/deployments')) {
        return Response.json({
          success: true,
          result: {
            deployments: [
              {
                id: providerDeploymentId,
                created_on: '2026-12-16T20:00:00Z',
                versions: [{ version_id: activeVersionId, percentage: 100 }],
              },
            ],
          },
        });
      }
      return Response.json({
        success: true,
        result: { id: activeVersionId, annotations: {} },
      });
    };

  expect(
    await verifySatelliteReadback({
      ...request,
      app: 'workspace',
      deployment: {
        status: 'unknown',
        sha,
        satelliteWrites: [{ baselineVersion }],
      } as Deployment,
      outcome: 'failed',
      fetcher: workspaceFailFetch(baselineVersion),
    })
  ).toEqual({ providerDeploymentId, versionId: baselineVersion });
  expect(buildInfoFetched).toBe(false);

  // Never resolves failed when Cloudflare is serving a non-baseline version.
  expect(
    await verifySatelliteReadback({
      ...request,
      app: 'workspace',
      deployment: {
        status: 'unknown',
        sha,
        satelliteWrites: [{ baselineVersion }],
      } as Deployment,
      outcome: 'failed',
      fetcher: workspaceFailFetch(candidateVersion),
    })
  ).toBeUndefined();
});

it('admits every catalog isSatelliteProduction app and refuses non-satellite projects', async () => {
  const satellites = PROJECTS.filter((project) =>
    isSatelliteProduction(project.id, 'production')
  );
  expect(satellites.length).toBe(15);
  for (const project of satellites) {
    const isShortener = project.id === 'shortener';
    const buildInfoOrigin =
      BUILD_INFO_ORIGINS[project.id] ?? `https://${project.id}.tuturuuu.com`;
    expect(
      await verifySatelliteReadback({
        ...request,
        app: project.id,
        ...(isShortener
          ? { shortenerToken: 'synthetic-shortener-read-token' }
          : {}),
        outcome: 'succeeded',
        fetcher: readback({
          app: project.id,
          ...(isShortener
            ? {
                account: SHORTENER_CF_ACCOUNT_ID,
                expectedToken: 'synthetic-shortener-read-token',
              }
            : {}),
          buildInfoOrigin,
        }),
      }),
      project.id
    ).toEqual({ providerDeploymentId, versionId });
  }

  for (const nonSatellite of ['calendar', 'wiki', 'not-a-satellite']) {
    let called = false;
    expect(
      await verifySatelliteReadback({
        ...request,
        app: nonSatellite,
        outcome: 'succeeded',
        fetcher: async () => {
          called = true;
          return Response.json({ success: true });
        },
      }),
      nonSatellite
    ).toBeUndefined();
    expect(called).toBe(false);
  }
});
