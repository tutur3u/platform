import { expect, it } from 'vitest';
import { verifySatelliteReadback } from './satellite-readback';
import type { Deployment } from './types';

const sha = 'a'.repeat(40);
const providerDeploymentId = '10000000-0000-4000-8000-000000000000';
const versionId = '20000000-0000-4000-8000-000000000000';

function readback({
  activeId = providerDeploymentId,
  publicSha = sha,
  move = false,
} = {}) {
  let reads = 0;
  return async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = String(input);
    if (url === 'https://chat.tuturuuu.com/api/build-info') {
      expect(options?.headers).toBeUndefined();
      return Response.json({ commitHash: publicSha });
    }
    expect(url).toContain('/workers/scripts/tuturuuu-chat/');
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
