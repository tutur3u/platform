import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { startVal } from '../src/main/val/start.ts';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';

test('only Settings can read or change consent', () => {
  for (const name of [
    'val.switch',
    'val.accept',
    'val.withdraw',
    'val.retry',
  ]) {
    assert.equal(mayAsk('settings', 'settings', name, {}), true);
    assert.equal(mayAsk('apps', 'chat', name, {}), false);
    assert.equal(mayAsk('search', 'search', name, {}), false);
  }
});

test('unavailable policy, lock and account changes stop use', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-host-'));
  const file = join(root, 'agreement.json');
  const page = { project: null, isCurrent: () => true };
  let stops = 0;
  let allowed = false;
  const controller = new AbortController();
  const session = {
    keys: 'all' as const,
    current: () => allowed,
    signal: controller.signal,
    cancelVal() {
      stops++;
      controller.abort();
    },
  };
  const val = startVal(file, () => {}, {
    session: () => (allowed ? session : null),
    hasKey: () => false,
    removeKey: async () => false,
    removeOne: async () => false,
  });
  t.after(() => {
    val.dispose();
    setLocked(false);
    rmSync(root, { recursive: true, force: true });
  });
  const ask = (name: string, value = {}) =>
    val.table.run(name, value, page.isCurrent, page);
  val.follow('test');
  assert.equal((await ask('val.switch')).ok, false);
  allowed = true;
  const state = await ask('val.switch');
  assert.ok(state.ok);
  const { round } = state.value as { round: number };
  const decision = { agreed: true, round, version: NOTICE_VERSION };
  assert.equal((await ask('val.accept', decision)).ok, true);
  assert.equal(val.mayUse(), true);
  const before = stops;
  setLocked(true);
  assert.ok(stops > before);
  assert.equal(val.mayUse(), false);
  setLocked(false);
  val.follow(undefined);
  assert.equal(val.mayUse(), false);
  val.follow('another');
  assert.equal(val.mayUse(), false);
  assert.equal((await ask('val.accept', decision)).ok, false);
});

test('a replacement session cannot accept a notice opened in the old session', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-replace-'));
  const page = { project: null, isCurrent: () => true };
  const fresh = () => {
    const controller = new AbortController();
    return {
      keys: 'all' as const,
      signal: controller.signal,
      current: () => !controller.signal.aborted,
      cancelVal: () => controller.abort(),
    };
  };
  let session = fresh();
  const val = startVal(join(root, 'val.json'), () => {}, {
    session: () => session,
    hasKey: () => false,
    removeKey: async () => false,
    removeOne: async () => false,
  });
  t.after(() => {
    val.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  val.follow('first');
  const state = await val.table.run('val.switch', {}, page.isCurrent, page);
  assert.ok(state.ok);
  const { round } = state.value as { round: number };
  const old = session;
  session = fresh();
  const answer = await val.table.run(
    'val.accept',
    { round, agreed: true, version: NOTICE_VERSION },
    page.isCurrent,
    page
  );
  assert.equal(answer.ok, false);
  assert.equal(old.signal.aborted, true);
  assert.equal(val.mayUse(), false);
});
