import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  listNameDraft as openDraft,
  type ListNameDraft,
} from '../src/main/this-mac/list-name-draft.ts';
import { meta, setMeta } from '../src/main/this-mac/database.ts';
import { aMac } from './this-mac-help.ts';

function listNameDraft(store: Parameters<typeof openDraft>[0]) {
  const draft = openDraft(store, true);
  assert.ok(draft);
  return draft;
}

test('disabled restoration does not access the planner', () => {
  const store = new Proxy(
    {},
    {
      get() {
        throw new Error('unexpected access');
      },
    }
  );
  assert.equal(openDraft(store as Parameters<typeof openDraft>[0]), undefined);
});

test('list names reopen only as suggestions in the original encrypted planner', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  const before = store.lists();
  const [list] = before;
  assert.ok(list);
  const format = meta(store.db, 'format');
  const draft: ListNameDraft = {
    list: null,
    original: '',
    text: '  draft-marker-38419  ',
    phase: 'editing',
  };
  const old = listNameDraft(store);
  assert.equal(old.replace(null, draft), false);
  assert.equal(old.replace(store, draft), true);
  const another = (await mac.begin()).store;
  assert.equal(old.replace(another, null), false);
  assert.equal(listNameDraft(another).draft, null);
  store.db.close();
  assert.equal(
    readFileSync(join(place.folder, 'mac.db')).includes(draft.text),
    false
  );
  const again = (await mac.start(place)).store;
  assert.deepEqual(listNameDraft(again).draft, draft);
  for (const phase of ['waiting', 'refused'] as const) {
    const rename: ListNameDraft = {
      ...draft,
      list: list.id,
      original: list.name,
      phase,
    };
    assert.equal(listNameDraft(again).replace(again, rename), true);
    assert.deepEqual(listNameDraft(again).draft, rename);
  }
  again.db.close();
  const reopened = (await mac.start(place)).store;
  assert.equal(listNameDraft(reopened).draft?.phase, 'refused');
  assert.deepEqual(reopened.lists(), before);
  assert.equal(meta(reopened.db, 'format'), format);
});

test('stale writes and clears cannot erase a newer list name or revive a cancelled one', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const fresh = listNameDraft(store);
  const first: ListNameDraft = {
    list: null,
    original: '',
    text: 'Trip',
    phase: 'waiting',
  };
  assert.ok(fresh.replace(store, first));
  const pending = listNameDraft(store);
  assert.ok(
    pending.replace(store, { ...first, text: 'Trip 2', phase: 'editing' })
  );
  assert.equal(pending.replace(store, null), false);
  assert.equal(pending.replace(store, { ...first, phase: 'refused' }), false);
  assert.equal(listNameDraft(store).draft?.text, 'Trip 2');
  assert.equal(
    listNameDraft(store).replace(store, { ...first, text: 'x'.repeat(4097) }),
    false
  );
  assert.ok(listNameDraft(store).replace(store, null));
  assert.equal(fresh.replace(store, first), false);
  assert.equal(listNameDraft(store).draft, null);
  setMeta(store.db, 'task_list_name_v1', 'broken');
  assert.throws(() => listNameDraft(store), /Unreadable list draft/);
  assert.equal(meta(store.db, 'task_list_name_v1'), 'broken');
});
