import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getThreadCounts } from './release-pr-review.mjs';

const options = { repo: 'owner/repo', pr: '3' };
const page = (nodes, hasNextPage, endCursor) =>
  JSON.stringify({
    data: {
      repository: {
        pullRequest: {
          reviewThreads: { nodes, pageInfo: { hasNextPage, endCursor } },
        },
      },
    },
  });

test('the owned PR thread reader pages GitHub and counts active unresolved threads', () => {
  const calls = [];
  const run = (command, args) => {
    assert.equal(command, 'gh');
    assert.deepEqual(args.slice(0, 2), ['api', 'graphql']);
    assert.ok(args.includes('owner=owner'));
    assert.ok(args.includes('repo=repo'));
    assert.ok(args.includes('number=3'));
    calls.push(args);
    return calls.length === 1
      ? page(
          [{ id: 'active', isResolved: false, isOutdated: false }],
          true,
          'next'
        )
      : page(
          [
            { id: 'resolved', isResolved: true, isOutdated: false },
            { id: 'old', isResolved: false, isOutdated: true },
          ],
          false,
          null
        );
  };
  assert.deepEqual(getThreadCounts(run, options), {
    total: 3,
    resolved: 1,
    unresolved: 2,
    outdated: 1,
    active_unresolved: 1,
  });
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes('cursor=next'));
});

test('PR review thread API failures and invalid pagination refuse', () => {
  assert.throws(
    () => getThreadCounts(() => '{"errors":[{}]}', options),
    /incomplete PR review threads/u
  );
  assert.throws(
    () => getThreadCounts(() => page([], true, 'same'), options),
    /invalid review thread page cursor/u
  );
  assert.throws(
    () => getThreadCounts(() => page([{ id: 'x' }], false), options),
    /Invalid PR review thread/u
  );
});

test('the PR watcher ships a byte-identical copy of the owned read and evaluation code', () => {
  assert.deepEqual(
    readFileSync(new URL('./release-pr-review.mjs', import.meta.url)),
    readFileSync(
      new URL(
        '../../plugins/tuturuuu/skills/tuturuuu-pr-merge-sync/scripts/standalone-release-pr-review.mjs',
        import.meta.url
      )
    )
  );
});
