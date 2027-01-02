import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELETED, olderFrom, UPGRADES } from './contract.mjs';
import { WAYS } from './deleted-rules.mjs';
import { TRIALS } from './signed-run.mjs';

test('each way from 1.1.1 is a trial of its own that publishing counts', () => {
  assert.equal(TRIALS.length, 13);
  for (const way of DELETED.ways) {
    assert.ok(WAYS.includes(way));
    assert.ok(UPGRADES.includes(`1.1.1-${way}`));
    assert.ok(TRIALS.includes(`From 1.1.1-${way} to the next version`));
    const from = olderFrom({ UPDATE_FROM: `1.1.1-${way}` });
    assert.equal(from.version, '1.1.1');
    assert.equal(from.way, way);
    assert.equal(from.list, 'native/releases.json');
  }
  assert.equal(olderFrom({ UPDATE_FROM: '1.1.1' }).way, undefined);
  for (const UPDATE_FROM of [
    '1.1.0-quit',
    '1.1.1-',
    '1.1.1-button',
    '1.1.2-quit',
  ])
    assert.throws(() => olderFrom({ UPDATE_FROM }), /Unknown older/u);
});
