import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { isLocked, setLocked } from '../src/main/lock/state.ts';
import { createOwnCalls, type OwnTable } from '../src/main/pages/own-calls.ts';
import { MOST_BYTES, saveTable } from '../src/main/pages/save-file.ts';

let folder = '';
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'save-call-'));
});
afterEach(() => {
  setLocked(false);
  rmSync(folder, { recursive: true, force: true });
});

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1,
]);
const file = (change: object = {}) => ({
  name: 'QR',
  kind: 'png',
  bytes: PNG,
  ...change,
});

/** As a page reaches it, through the list of all calls. */
function pageCall(
  chosen: string | null | Error = join(folder, 'QR.png'),
  meanwhile = () => {}
) {
  const state = { isOpen: true, isHere: true, clicks: 1, asked: 0 };
  let close = () => {};
  /** Another part of the app that asks the person something. */
  const other: OwnTable = {
    names: ['other.ask'],
    asks: ['other.ask'],
    run: () =>
      new Promise((resolve) => {
        close = () => resolve({ ok: true, value: null });
      }),
  };
  const calls = createOwnCalls(
    [
      other,
      saveTable({
        async choose() {
          state.asked++;
          meanwhile();
          if (chosen instanceof Error) throw chosen;
          return chosen;
        },
      }),
    ],
    () => state.isOpen
  );
  const asking = {
    wasClicked: () => state.clicks-- > 0,
    page: { project: null, isCurrent: () => state.isHere },
  };
  return {
    state,
    save: (given: unknown = file()) => calls('saveFile', given, asking),
    askOther: () => calls('other.ask', {}, asking),
    closeOther: () => close(),
  };
}
const failed = { ok: false, why: 'failed' };

test('the call saves after a click, and one click saves once', async () => {
  const { save, state } = pageCall();
  assert.deepEqual(await save(), { ok: true, value: 'saved' });
  assert.deepEqual(await save(), failed);
  assert.equal(state.asked, 1);
  assert.deepEqual(readdirSync(folder), ['QR.png']);
});

test('without a click, a page or an open app the call asks nobody', async () => {
  for (const change of [{ clicks: 0 }, { isHere: false }, { isOpen: false }]) {
    const { save, state } = pageCall();
    Object.assign(state, change);
    assert.deepEqual(await save(), failed, Object.keys(change)[0]);
    assert.equal(state.asked, 0);
  }
  assert.deepEqual(readdirSync(folder), []);
});

test('a page that goes or an app that is locked during the question writes nothing', async () => {
  for (const change of [{ isHere: false }, { isOpen: false }]) {
    const { save, state } = pageCall(join(folder, 'QR.png'), () =>
      Object.assign(state, change)
    );
    assert.deepEqual(await save(), failed, Object.keys(change)[0]);
    assert.equal(state.asked, 1);
  }
  assert.deepEqual(readdirSync(folder), []);
});

test('a document as Markdown goes the same way, and holds every letter', async () => {
  const words = '# Phở\n\nĂn quả nhớ kẻ trồng cây 😀\n';
  const text = words.repeat(100_000);
  const place = join(folder, 'Phở.md');
  for (const change of [{ clicks: 0 }, { isHere: false }, { isOpen: false }])
    for (const isMeanwhile of [false, true]) {
      if (isMeanwhile && 'clicks' in change) continue;
      const { save, state } = pageCall(place, () => {
        if (isMeanwhile) Object.assign(state, change);
      });
      if (!isMeanwhile) Object.assign(state, change);
      const bytes = new TextEncoder().encode(words);
      const answer = await save({ name: 'Phở', kind: 'md', bytes });
      assert.deepEqual(answer, failed);
      assert.deepEqual(readdirSync(folder), []);
    }
  for (const given of [text, '']) {
    const bytes = new TextEncoder().encode(given);
    const answer = await pageCall(place).save({
      name: 'Phở',
      kind: 'md',
      bytes,
    });
    assert.deepEqual(answer, { ok: true, value: 'saved' });
    assert.equal(readFileSync(place, 'utf8'), given);
  }
});

test('a place chosen before a lock does not count after it is opened again', async () => {
  const { save, state } = pageCall(join(folder, 'QR.png'), () => {
    setLocked(true);
    setLocked(false);
  });
  assert.deepEqual(await save(), { ok: true, value: 'cancelled' });
  assert.equal(isLocked(), false);
  assert.equal(state.asked, 1);
  assert.deepEqual(readdirSync(folder), []);
});

test('while another part of the app asks something, no window opens', async () => {
  const { save, askOther, closeOther, state } = pageCall();
  state.clicks = 2;
  const other = askOther();
  assert.deepEqual(await save(), failed);
  assert.equal(state.asked, 0);
  closeOther();
  await other;
  assert.deepEqual(await save(), { ok: true, value: 'saved' });
});

test('the call answers with fixed words only', async () => {
  const large = new Uint8Array(MOST_BYTES + 1);
  large.set(PNG);
  assert.deepEqual(await pageCall(null).save(), {
    ok: true,
    value: 'cancelled',
  });
  assert.deepEqual(await pageCall(join(folder, 'QR.sh')).save(), {
    ok: true,
    value: 'wrong_ending',
  });
  assert.deepEqual(await pageCall().save(file({ bytes: large })), {
    ok: true,
    value: 'too_large',
  });
  assert.deepEqual(await pageCall().save(file({ path: '/tmp/x' })), {
    ok: false,
    why: 'not-allowed',
  });
  const full = Object.assign(new Error(folder), { code: 'ENOSPC' });
  assert.deepEqual(await pageCall(full).save(), {
    ok: true,
    value: 'disk_full',
  });
  assert.deepEqual(await pageCall(new Error(folder)).save(), failed);
});
