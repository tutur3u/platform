import assert from 'node:assert/strict';
import test from 'node:test';
import { exceptionReceipt, receiptRead } from './exception-pr-receipt.mjs';
const head = 'a'.repeat(40);
function proof({
  behindAt = 0,
  workflow = {},
  change = {},
  check = {},
  move = false,
  count = 1,
} = {}) {
  let reads = 0;
  const api = (path) => {
    if (path === 'pulls/42') {
      reads++;
      return {
        number: 42,
        state: 'open',
        draft: false,
        base: { ref: 'main', sha: 'c'.repeat(40) },
        head: { sha: move && reads === 2 ? 'b'.repeat(40) : head },
      };
    }
    if (path === 'compare/main...' + head + '?per_page=1')
      return {
        behind_by: reads === behindAt ? 1 : 0,
        status: 'ahead',
        ahead_by: 1,
        base_commit: { sha: 'c'.repeat(40) },
      };
    if (path.startsWith('actions/runs/')) {
      const id = Number(path.split('/').at(-1));
      return {
        id,
        repository: { full_name: 'tutur3u/platform' },
        event: 'pull_request',
        head_sha: head,
        path:
          '.github/workflows/' +
          (id === 101 ? 'turbo-unit-tests.yaml' : 'type-check.yaml'),
        status: 'completed',
        conclusion: 'success',
        check_suite_id: id + 100,
        ...workflow,
      };
    }
    assert(path.startsWith('commits/' + head + '/check-runs?filter=latest&'));
    const name = new URLSearchParams(path.split('?')[1]).get('check_name');
    const types = name === 'Queue verdict: Types';
    return {
      total_count: count,
      check_runs: [
        {
          id: types ? 2 : 1,
          details_url:
            'https://github.com/tutur3u/platform/actions/runs/' +
            (types ? '102/job/2' : '101/job/1'),
          check_suite: { id: types ? 202 : 201 },
          name,
          head_sha: head,
          app: { id: 15368 },
          status: 'completed',
          conclusion: 'success',
          ...(types ? check : {}),
        },
      ],
    };
  };
  return exceptionReceipt(42, head, api, () => ({
    number: 42,
    head,
    approved: true,
    owner: 'owner',
    reviewer: 'reader',
    receipt: 'independent-review',
    holds: [],
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    ...change,
  }));
}
test('only two successful Actions verdicts on a stable reviewed PR yield a receipt', () => {
  assert.deepEqual(
    proof().checks.map((c) => c.id),
    [1, 2]
  );
  for (const check of [
    { conclusion: 'skipped' },
    { conclusion: 'neutral' },
    { conclusion: 'failure' },
    { status: 'queued' },
    { app: { id: 1 } },
    { head_sha: 'b'.repeat(40) },
    { id: 1 },
  ])
    assert.throws(() => proof({ check }));
  for (const count of [0, 2]) assert.throws(() => proof({ count }));
  assert.throws(() => proof({ move: true }));
});
test('refuses absent, stale, unrelated, held and self reviews', () => {
  for (const change of [
    { approved: false },
    { receipt: '' },
    { reviewer: ' OWNER ' },
    { reviewer: '' },
    { holds: ['stop'] },
    { expiresAt: '2000-01-01T00:00:00Z' },
    { head: 'c'.repeat(40) },
    { number: 43 },
  ])
    assert.throws(() => proof({ change }));
});

test('receipt binds each workflow and caps freshness at two minutes', () => {
  const now = Date.now();
  const result = proof({
    change: { expiresAt: new Date(now + 3600000).toISOString() },
  });
  assert(Date.parse(result.expiresAt) <= Date.now() + 120000);
  for (const workflow of [
    { event: 'push' },
    { head_sha: 'b'.repeat(40) },
    { path: '.github/workflows/other.yaml' },
    { check_suite_id: 1 },
    { conclusion: 'skipped' },
    { repository: { full_name: 'other/repo' } },
  ])
    assert.throws(() => proof({ workflow }));
  assert.throws(() =>
    proof({
      check: {
        details_url:
          'https://github.com/tutur3u/platform/actions/runs/102/job/3',
      },
    })
  );
});

test('refuses an outdated head before or after checking the workflows', () => {
  for (const behindAt of [1, 2]) assert.throws(() => proof({ behindAt }));
});
test('CLI reads use a minimal environment and still reject stderr', () => {
  const source = {
    HOME: '/tmp/example',
    PATH: '/bin',
    CLAUDECODE: '1',
    AI_AGENT: '1',
    CODEX_THREAD_ID: 'test',
  };
  const run = (_cmd, _args, { env }) => {
    assert.deepEqual(env, { HOME: source.HOME, PATH: source.PATH });
    return { status: 0, stderr: '', stdout: '{}' };
  };
  assert.deepEqual(receiptRead('pulls/42', run, source), {});
  assert.throws(() =>
    receiptRead(
      'pulls/42',
      () => ({ status: 0, stderr: 'stale', stdout: '{}' }),
      source
    )
  );
});
