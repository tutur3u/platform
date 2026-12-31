import assert from 'node:assert/strict';
import test from 'node:test';
import { contacts } from '../src/main/places/apps/contacts.ts';
import { aPlace, BEN, SCHOOL, type Site, TEAM } from './places-help.ts';
import { placeRules } from './places-rules.ts';

const id = '00000000-0000-4000-8000-000000000001';
const base = `/api/v1/workspaces/${TEAM}/users`;
const person = {
  id,
  ws_id: TEAM,
  display_name: 'Fixture',
  full_name: null,
  note: 'omit',
  archived: true,
};
function site(row: object = person): Site {
  return {
    another() {},
    answer({ path }) {
      if (path === base + '/' + id) return { value: [row] };
      assert.equal(path, base + '?from=0&limit=50');
      return { value: { data: [row], count: 2 } };
    },
  };
}

placeRules({
  app: contacts,
  site,
  kind: 'person',
  id,
  lists: [['people', { from: 0 }]],
});

test('the directory distinguishes absent private fields from empty ones', async () => {
  const { online, word } = aPlace(contacts, site());
  const list = await online.list('contacts', await word(), 'people', {
    from: 0,
  });
  assert.ok(list.is === 'here');
  assert.equal(list.value.next, '1');
  const row = list.value.rows[0]!;
  assert.equal(row.fields.archived, true);
  assert.equal(row.fields.privateHidden, true);
  assert.equal(row.locked.phone, 'hidden');
  assert.equal(JSON.stringify(row).includes('omit'), false);
  const blank = aPlace(
    contacts,
    site({ id, ws_id: TEAM, phone: null, address: null, email: null })
  );
  const detail = await blank.online.read(
    'contacts',
    await blank.word(),
    'person',
    id
  );
  assert.ok(detail.is === 'here');
  assert.equal(detail.value.fields.privateHidden, false);
  assert.equal(detail.value.fields.nameHidden, true);
});

test('only the requested person and workspace can supply a detail', async () => {
  for (const data of [
    [{ ...person, ws_id: SCHOOL }],
    [{ ...person, id: SCHOOL }],
    [],
    null,
  ]) {
    const place = aPlace(contacts, {
      another() {},
      answer: () => ({ value: data }),
    });
    const result = await place.online.read(
      'contacts',
      await place.word(),
      'person',
      id
    );
    assert.equal(
      result.is,
      Array.isArray(data) && data.length === 0 ? 'gone' : 'closed'
    );
  }
});

test('a change of account discards an outstanding directory read', async () => {
  const fake = site();
  const place = aPlace(contacts, {
    ...fake,
    answer(request) {
      place.change(BEN);
      return fake.answer(request);
    },
  });
  const answer = await place.online.list(
    'contacts',
    await place.word(),
    'people',
    { from: 0 }
  );
  assert.equal(answer.is, 'closed');
});
