import assert from 'node:assert/strict';
import test from 'node:test';
import { desktopResults } from './desktop-results.mjs';

test('signing and delivery evidence survive a shared workflow full of Linux ticks', async () => {
  const sha = 'a'.repeat(40);
  const canary = '^Private Canary from ';
  const stable = '^Release Tuturuuu from ';
  const patterns = new Map([
    [canary, {}],
    [stable, {}],
  ]);
  const names = [
    'canary-sign',
    'Sign and notarize the Mac app',
    'canary-approval',
  ];
  const created = '2026-12-28T07:20:00Z';
  const publish =
    'Revalidate the offer and replace only the private feed snapshot';
  let requests = 0;
  const records = await desktopResults(async (path) => {
    requests++;
    if (path.startsWith('/deployments?')) {
      const environment = path.includes('desktop-beta')
        ? 'desktop-beta'
        : 'desktop-owner-approval';
      const ids = environment === 'desktop-beta' ? [1, 2] : [3];
      return ids.map((id) => ({ id, environment, sha, ref: 'main' }));
    }
    if (path.startsWith('/deployments/')) {
      const id = Number(path.split('/')[2]);
      return [
        {
          log_url: `https://github.com/tutur3u/platform/actions/runs/${100 + id}/job/${id}`,
        },
      ];
    }
    if (path.startsWith('/actions/jobs/')) {
      const id = Number(path.split('/')[3]);
      return {
        id,
        name: names[id - 1],
        run_id: 100 + id,
        run_attempt: 1,
        head_sha: sha,
        started_at: created,
        conclusion: 'success',
        steps: [{ name: publish, conclusion: 'success' }],
      };
    }
    const id = Number(path.split('/')[3]);
    return {
      id,
      created_at: created,
      head_branch: 'main',
      head_sha: sha,
      event: 'workflow_dispatch',
      display_title: (id === 102 ? stable : canary).slice(1) + sha,
      path: '.github/workflows/desktop-nightly-release.yaml',
    };
  }, patterns);
  assert.deepEqual(
    records.map(({ id, steps }) => [id, steps]),
    [
      [101, ['job:canary-sign']],
      [102, ['job:Sign and notarize the Mac app']],
      [103, [publish]],
    ]
  );
  assert.equal(requests, 11);
});
