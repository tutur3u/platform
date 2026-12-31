import assert from 'node:assert/strict';
import test from 'node:test';
import { cms } from '../src/main/places/apps/cms.ts';
import { aPlace, SCHOOL, type Site, TEAM } from './places-help.ts';
import { placeRules } from './places-rules.ts';

const collectionId = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
const base = `/api/v1/workspaces/${TEAM}/external-projects/`;
const fixture = {
  id,
  ws_id: TEAM,
  collection_id: collectionId,
  title: 'Fixture',
  metadata: 'omit',
  status: 'draft',
};
function site(row: object = fixture): Site {
  return {
    another() {},
    answer({ path }) {
      if (path === base + 'collections')
        return {
          value: [
            {
              id: collectionId,
              title: 'Section',
              ws_id: TEAM,
              is_enabled: false,
            },
          ],
        };
      assert.ok(
        path === base + 'entries' ||
          path === base + 'entries?collectionId=' + collectionId
      );
      return { value: [row] };
    },
  };
}
placeRules({
  app: cms,
  site,
  kind: 'entry',
  id,
  lists: [
    ['collections', {}],
    ['entries', { collectionId }],
  ],
});

test('every CMS entry carries its publication state and visible summary', async () => {
  for (const status of ['published', 'draft', 'scheduled', 'archived']) {
    const { online, word } = aPlace(cms, site({ ...fixture, status }));
    const reply = await online.list('cms', await word(), 'entries', {
      collectionId,
    });
    assert.ok(reply.is === 'here');
    const row = reply.value.rows[0]!;
    assert.equal(row.fields.status, status);
    assert.equal('metadata' in row.fields, false);
    assert.deepEqual(Object.keys(row.locked), Object.keys(row.fields));
  }
  assert.ok(Object.values(cms.routes).every((route) => route.method === 'GET'));
});

test('unknown state, different collection and different workspace are refused', async () => {
  for (const change of [
    { status: null },
    { collection_id: id },
    { ws_id: SCHOOL },
  ]) {
    const { online, word } = aPlace(cms, site({ ...fixture, ...change }));
    assert.equal(
      (await online.list('cms', await word(), 'entries', { collectionId })).is,
      'closed'
    );
  }
});

test('a missing CMS setup does not look like an empty collection', async () => {
  for (const status of [403, 404]) {
    const { online, word } = aPlace(cms, {
      another() {},
      answer: () => ({ status, value: {} }),
    });
    assert.deepEqual(
      await online.list('cms', await word(), 'collections', {}),
      {
        is: 'closed',
        why: 'no-access',
      }
    );
  }
});

test('disabled sections, blank titles and contact messages use only display fields', async () => {
  const { online, word } = aPlace(
    cms,
    site({
      ...fixture,
      title: '   ',
      summary: 'Synthetic message',
      email: 'sender@example.invalid',
      profile_data: { note: 'private fixture' },
    })
  );
  const place = await word();
  const list = await online.list('cms', place, 'collections', {});
  assert.ok(list.is === 'here');
  assert.equal(list.value.rows[0]?.fields.enabled, false);
  const entries = await online.list('cms', place, 'entries', { collectionId });
  assert.ok(entries.is === 'here');
  assert.deepEqual(entries.value.rows[0]?.fields, {
    title: '',
    subtitle: '',
    summary: 'Synthetic message',
    status: 'draft',
    collection: collectionId,
  });
  for (const key of [
    'sender@example.invalid',
    'profile_data',
    'private fixture',
  ])
    assert.ok(!JSON.stringify(entries).includes(key));
});
