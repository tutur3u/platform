import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assertWorkflow, OLDER_WORKFLOW } from './approval.mjs';
import { sha256, WORKFLOW } from './contract.mjs';

const tree = 'b'.repeat(40);

test('one named build may have the workflow without the folder that main added', () => {
  const path = join('../../.github/workflows', WORKFLOW);
  const here = readFileSync(join(import.meta.dirname, path), 'utf8');
  const folder = '            apps/desktop/app/src/main/engine\n';
  const parts = here.split(folder);
  assert.equal(parts.length, 3);
  const there = parts.join('');
  const { source, build } = OLDER_WORKFLOW;
  const why = 'Main has another workflow, so OLDER_WORKFLOW has to go';
  assert.equal(sha256(here), OLDER_WORKFLOW.here, why);
  assert.equal(sha256(there), OLDER_WORKFLOW.there);

  assertWorkflow({ source, build }, there, here);
  for (const [request, older, main] of [
    [{ source: tree, build }, there, here],
    [{ source, build: '27010102' }, there, here],
    [{ source, build }, there + '\n', here],
    [{ source, build }, parts[0] + folder + parts[1] + parts[2], here],
    [{ source, build }, there, here + '\n'],
    // The same two files the other way round.
    [{ source, build }, here, there],
  ])
    assert.throws(
      () => assertWorkflow(request, older, main),
      /Workflow differs from source/u
    );
  // The normal case, for this build and for any other.
  assertWorkflow({ source, build }, here, here);
  assertWorkflow({ source: tree, build: '27010201' }, here, here);
  assert.throws(() => assertWorkflow({ source: tree, build }, 'a', 'b'));
});
