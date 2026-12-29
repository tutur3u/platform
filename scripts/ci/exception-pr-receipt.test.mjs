import assert from 'node:assert/strict';
import test from 'node:test';
import { exceptionReceipt } from './exception-pr-receipt.mjs';
const head = 'a'.repeat(40);
function proof({ change = {}, check = {}, move = false, count = 1 } = {}) {
  let reads = 0;
  const api = (path) => {
    if (path === 'pulls/42') {
      reads++;
      return {
        number: 42,
        state: 'open',
        draft: false,
        base: { ref: 'main' },
        head: { sha: move && reads === 2 ? 'b'.repeat(40) : head },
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
