import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertNewestIosBuild,
  originalBuildHistory,
} from './build-test-notes.mjs';

const sha = 'e'.repeat(40);
const identity = { version: '0.20.4', number: '1000000', sourceSha: sha };
const history = {
  build: identity,
  releases: [
    {
      version: '0.20.4',
      changes: ['add scoped timezone settings and preserve calendar instants'],
    },
  ],
};

test('distribution stops when a newer iOS build was uploaded meanwhile', async () => {
  const paths = [];
  const apple = (version) => async (path) => {
    paths.push(path);
    return { data: version ? [{ attributes: { version } }] : [] };
  };
  await assertNewestIosBuild(apple('1000002'), 'app', '1000002');
  await assertNewestIosBuild(apple(undefined), 'app', '1000002');
  await assert.rejects(
    assertNewestIosBuild(apple('1000003'), 'app', '1000002'),
    /newer iOS build 1000003/
  );
  assert.match(
    decodeURIComponent(paths[0]),
    /filter\[preReleaseVersion\.platform\]=IOS/
  );
});

// Store releases run on main; builds uploaded before main took over were
// published from the retired production branch.
for (const uploadBranch of ['main', 'production']) {
  test(`ledger builds find their ${uploadBranch} upload run past many review retries`, async () => {
    const ledgerHistory = history;
    const pages = [];
    const run = (_command, args) => {
      const path = args[1];
      if (_command === 'unzip') return JSON.stringify(ledgerHistory);
      if (path.includes('/workflows/')) {
        const page = Number(/[?&]page=(\d+)/u.exec(path)[1]);
        const created = /[?&]created=([\d-]+)/u.exec(path)[1];
        const branch = /[?&]branch=([a-z]+)/u.exec(path)[1];
        pages.push(`${created}:${branch}:${page}`);
        // Earlier days and other branches hold no runs for this commit.
        if (created !== '2026-11-20' || branch !== uploadBranch)
          return JSON.stringify({ workflow_runs: [] });
        // A full first page of review retries for the same commit.
        if (page === 1)
          return JSON.stringify({
            workflow_runs: Array.from({ length: 100 }, (_, i) => ({
              id: 1000 + i,
              head_branch: uploadBranch,
              head_sha: sha,
              display_title: 'Mobile Store Deployment (retry_ios_review)',
            })),
          });
        return JSON.stringify({
          workflow_runs: [
            {
              id: 55,
              head_branch: uploadBranch,
              head_sha: uploadBranch === 'main' ? 'a'.repeat(40) : sha,
              display_title:
                uploadBranch === 'main'
                  ? `Mobile Store Deployment ${sha} (release)`
                  : 'Mobile Store Deployment',
            },
          ],
        });
      }
      if (path.includes('/runs/55/artifacts'))
        return JSON.stringify({
          artifacts: [
            {
              id: 18,
              name: 'mobile-beta-release-history',
              expired: false,
              size_in_bytes: 400,
            },
          ],
        });
      if (path.endsWith('/artifacts/18/zip')) return Buffer.from('archive');
      // Retry runs carry no history artifact and must not be inspected.
      throw new Error(`Unexpected lookup ${path}`);
    };
    const ledger = async () => [
      {
        build: 1000000,
        version: '0.20.4',
        sha,
        shared: true,
        platforms: [],
      },
    ];
    assert.match(
      await originalBuildHistory('1000000', '0.20.4', {
        run,
        ledger,
        now: () => Date.parse('2026-11-22T08:00:00Z'),
      }),
      /calendar instants/
    );
    // One-day windows stay under GitHub's 1,000-result search cap; main is
    // searched before production, and the upload day is paged past its review
    // retries.
    assert.deepEqual(pages.slice(0, 7), [
      '2026-11-22:main:1',
      '2026-11-22:production:1',
      '2026-11-21:main:1',
      '2026-11-21:production:1',
      '2026-11-20:main:1',
      ...(uploadBranch === 'main'
        ? ['2026-11-20:main:2', '2026-11-20:production:1']
        : ['2026-11-20:production:1', '2026-11-20:production:2']),
    ]);
  });
}

test('ledger builds ignore a run on another branch for the same commit', async () => {
  const run = (_command, args) => {
    const path = args[1];
    if (path.includes('/workflows/'))
      return JSON.stringify({
        workflow_runs: [
          {
            id: 55,
            head_branch: 'feature',
            head_sha: sha,
            display_title: 'Mobile Store Deployment (release)',
          },
        ],
      });
    throw new Error(`Unexpected lookup ${path}`);
  };
  await assert.rejects(
    originalBuildHistory('1000000', '0.20.4', {
      run,
      ledger: async () => [
        { build: 1000000, version: '0.20.4', sha, shared: true, platforms: [] },
      ],
      now: () => Date.parse('2026-11-22T08:00:00Z'),
    }),
    (error) =>
      /Original beta history is unavailable/.test(error.message) &&
      /ledger beta history artifact is unavailable/.test(error.cause?.message)
  );
});
