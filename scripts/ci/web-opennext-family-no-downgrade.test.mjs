import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  assertFamilyForward,
  captureFamilyVersion,
} from './web-opennext-family-no-downgrade.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const OLDER = '1'.repeat(40);
const NEWER = '2'.repeat(40);
const VERSION_ID = '11111111-2222-4333-8444-555555555555';
const DEPLOY_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

test('captureFamilyVersion reads active 100% serving message and handles first deploy 404', async () => {
  const fetcher = async (url) => {
    if (url.endsWith('/tuturuuu-web-dashboard/deployments')) {
      return Response.json({
        success: true,
        result: {
          deployments: [
            {
              id: DEPLOY_ID,
              versions: [{ version_id: VERSION_ID, percentage: 100 }],
            },
          ],
        },
      });
    }
    if (url.endsWith(`/tuturuuu-web-dashboard/versions/${VERSION_ID}`)) {
      return Response.json({
        success: true,
        result: {
          id: VERSION_ID,
          annotations: { 'workers/message': `web-dashboard ${NEWER}` },
        },
      });
    }
    if (url.endsWith('/tuturuuu-web-newfam/deployments')) {
      return Response.json(
        {
          success: false,
          errors: [{ code: 10007, message: 'script not found' }],
        },
        { status: 404 }
      );
    }
    return new Response('', { status: 500 });
  };

  assert.deepEqual(
    await captureFamilyVersion({
      family: 'dashboard',
      accountId: ACCOUNT,
      token: 'cf-token',
      fetcher,
    }),
    {
      worker: 'tuturuuu-web-dashboard',
      exists: true,
      versionId: VERSION_ID,
      message: `web-dashboard ${NEWER}`,
    }
  );

  assert.deepEqual(
    await captureFamilyVersion({
      family: 'newfam',
      accountId: ACCOUNT,
      token: 'cf-token',
      fetcher,
    }),
    {
      worker: 'tuturuuu-web-newfam',
      exists: false,
      versionId: null,
      message: null,
    }
  );
});

test('captureFamilyVersion fails closed on split rollout or Cloudflare API error', async () => {
  await assert.rejects(
    () =>
      captureFamilyVersion({
        family: 'dashboard',
        accountId: ACCOUNT,
        token: 'cf-token',
        fetcher: async () =>
          Response.json({
            success: true,
            result: {
              deployments: [
                {
                  id: DEPLOY_ID,
                  versions: [
                    { version_id: VERSION_ID, percentage: 50 },
                    { version_id: DEPLOY_ID, percentage: 50 },
                  ],
                },
              ],
            },
          }),
      }),
    /split rollout/u
  );
  await assert.rejects(
    () =>
      captureFamilyVersion({
        family: 'dashboard',
        accountId: ACCOUNT,
        token: 'cf-token',
        fetcher: async () => new Response('', { status: 503 }),
      }),
    /Cannot read active family Worker/u
  );
});

test('assertFamilyForward refuses downgrading a newer or diverged live family Worker and allows forward/same/first deploys', async () => {
  const compare = (status) => async (url) =>
    Response.json(comparisonFor(url, status));

  // Older candidate attempting to replace newer live family Worker -> REFUSED
  await assert.rejects(
    () =>
      assertFamilyForward({
        family: 'dashboard',
        source: OLDER,
        captured: {
          worker: 'tuturuuu-web-dashboard',
          exists: true,
          versionId: VERSION_ID,
          message: `web-dashboard ${NEWER}`,
        },
        token: 'gh-token',
        fetcher: compare('ahead'),
      }),
    /downgrade/u
  );

  // Diverged live family Worker -> REFUSED
  await assert.rejects(
    () =>
      assertFamilyForward({
        family: 'dashboard',
        source: OLDER,
        captured: {
          worker: 'tuturuuu-web-dashboard',
          exists: true,
          versionId: VERSION_ID,
          message: `web-dashboard ${NEWER}`,
        },
        token: 'gh-token',
        fetcher: compare('diverged'),
      }),
    /downgrade/u
  );

  // Unparseable or empty message on existing Worker -> REFUSED (fail closed)
  for (const badMessage of ['', 'web-dashboard not-a-sha', null]) {
    await assert.rejects(
      () =>
        assertFamilyForward({
          family: 'dashboard',
          source: NEWER,
          captured: {
            worker: 'tuturuuu-web-dashboard',
            exists: true,
            versionId: VERSION_ID,
            message: badMessage,
          },
          token: 'gh-token',
          fetcher: compare('behind'),
        }),
      /does not identify its source/u
    );
  }

  // Forward deploy (live is behind source) -> ALLOWED
  await assert.doesNotReject(() =>
    assertFamilyForward({
      family: 'dashboard',
      source: NEWER,
      captured: {
        worker: 'tuturuuu-web-dashboard',
        exists: true,
        versionId: VERSION_ID,
        message: `web-dashboard ${OLDER}`,
      },
      token: 'gh-token',
      fetcher: compare('behind'),
    })
  );

  // Identical deploy -> ALLOWED
  await assert.doesNotReject(() =>
    assertFamilyForward({
      family: 'dashboard',
      source: NEWER,
      captured: {
        worker: 'tuturuuu-web-dashboard',
        exists: true,
        versionId: VERSION_ID,
        message: `web-dashboard ${NEWER}`,
      },
      token: 'gh-token',
      fetcher: compare('identical'),
    })
  );

  // First deploy (Worker does not exist yet) -> ALLOWED
  await assert.doesNotReject(() =>
    assertFamilyForward({
      family: 'dashboard',
      source: NEWER,
      captured: {
        worker: 'tuturuuu-web-dashboard',
        exists: false,
        versionId: null,
        message: null,
      },
      token: 'gh-token',
      fetcher: () => {
        throw new Error('must not compare when Worker does not exist');
      },
    })
  );
});
