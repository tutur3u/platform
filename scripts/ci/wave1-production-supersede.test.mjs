import assert from 'node:assert/strict';
import test from 'node:test';
import { compareUrl } from './github-compare-summary.mjs';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { sourceRelation } from './wave1-production-supersede.mjs';

const env = { GITHUB_REPOSITORY: 'fixture/repo', GITHUB_TOKEN: 'fixture' };
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const ancestor = 'c'.repeat(40);
const responseLimit = 1024 * 1024;

for (const [name, status, ahead, behind, mergeBase, secondPageCommits] of [
  ['ahead-N', 'ahead', 117, 0, base, [{ sha: 'd'.repeat(40) }]],
  ['ahead-1 (past the last commit)', 'ahead', 1, 0, base, []],
  ['identical', 'identical', 0, 0, base, []],
  ['behind', 'behind', 0, 1, head, []],
  ['diverged', 'diverged', 1, 1, ancestor, []],
]) {
  test(`source comparison reads the file-free page for ${name}`, async () => {
    const requests = [];
    const actual = await sourceRelation({
      env,
      base,
      head: status === 'identical' ? base : head,
      fetcher: async (url, { method }) => {
        requests.push(url);
        assert.equal(method, 'GET');
        const secondPage = new URL(url).searchParams.get('page') === '2';
        return Response.json(
          {
            status,
            base_commit: { sha: base },
            merge_base_commit: { sha: mergeBase },
            ahead_by: ahead,
            behind_by: behind,
            total_commits: ahead,
            commits: secondPage ? secondPageCommits : [{ sha: head }],
            // The page-1 mutant must trip the real bounded reader.
            ...(secondPage
              ? {}
              : {
                  files: [
                    {
                      filename: 'large.diff',
                      patch: '+'.repeat(responseLimit),
                    },
                  ],
                }),
          },
          { headers: { Link: '<https://fixture.invalid/?page=1>; rel="prev"' } }
        );
      },
    });
    assert.equal(actual, status);
    assert.deepEqual(requests, [
      `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/compare/${base}...${status === 'identical' ? base : head}?per_page=1&page=2`,
    ]);
  });
}

test('a file-free source comparison refuses one byte over the 1 MiB cap', async () => {
  const url = compareUrl(env.GITHUB_REPOSITORY, base, head);
  const empty = JSON.stringify(comparisonFor(url, 'ahead', { padding: '' }));
  const fits = responseLimit - Buffer.byteLength(empty);
  const relationWithPadding = (length) =>
    sourceRelation({
      env,
      base,
      head,
      fetcher: async () =>
        Response.json(
          comparisonFor(url, 'ahead', { padding: 'x'.repeat(length) })
        ),
    });

  assert.equal(await relationWithPadding(fits), 'ahead');
  await assert.rejects(
    relationWithPadding(fits + 1),
    /Control-plane response exceeded budget/u
  );
});
