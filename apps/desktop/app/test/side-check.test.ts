import assert from 'node:assert/strict';
import test from 'node:test';
import { actionsOf, sideEventOf, sideListOf } from '../src/main/side/check.ts';
import { SIDE_LIMITS, type SideList } from '../src/shared/side/list.ts';

const LIST: SideList = {
  app: 'notes',
  name: 'Notes',
  create: { id: 'new', text: 'New note' },
  search: { label: 'Search notes', answers: '' },
  groups: [
    {
      id: 'today',
      text: 'Today',
      rows: [
        { id: 'one', text: 'Kế hoạch <b>&amp;</b>', menu: 'note', depth: 1 },
        { id: 'two', text: 'Two', isFolded: true, initials: 'HA' },
      ],
    },
    { id: 'archive', text: 'Archive', isFolded: true, rows: [] },
  ],
  selected: 'one',
  menus: {
    note: [
      { id: 'archive', text: 'Archive' },
      { id: 'delete', text: 'Delete', isDanger: true, isDelete: true },
      { id: 'share', text: 'Share', isOff: true },
    ],
  },
};
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
/** The list with one part changed. */
const withRow = (row: object) => ({
  ...LIST,
  groups: [{ id: 'today', rows: [{ id: 'one', text: 'One', ...row }] }],
});

test('a list as agreed comes through, without fields that nobody knows', () => {
  assert.deepEqual(plain(sideListOf(LIST, 'notes')), LIST);
  const more = { ...LIST, url: 'https://example.com', html: '<b>' };
  assert.deepEqual(plain(sideListOf(more, 'notes')), LIST);
  assert.ok(sideListOf(withRow({ line: undefined }), 'notes'));
  assert.ok(sideListOf(withRow({ initials: 'Ế' }), 'notes'));
});

test('a list is refused as a whole for one wrong part', () => {
  const rows = Array.from({ length: SIDE_LIMITS.rows + 1 }, (_one, at) => ({
    id: `row-${at}`,
    text: 'Row',
  }));
  const group = (rows: unknown[]) => ({ ...LIST, groups: [{ id: 'g', rows }] });
  assert.ok(sideListOf(group(rows.slice(1)), 'notes'));
  const wrong: [string, unknown][] = [
    ['nothing', undefined],
    ['another app', { ...LIST, app: 'chat' }],
    ['no name', { ...LIST, name: ' ' }],
    ['an empty title', withRow({ text: '' })],
    ['a title that is no text', withRow({ text: 7 })],
    ['a long title', withRow({ text: 'a'.repeat(SIDE_LIMITS.text + 1) })],
    ['a line end', withRow({ text: 'one\ntwo' })],
    ['a turned text', withRow({ text: 'one \u202e two' })],
    ['half a character', withRow({ text: '\ud83d' })],
    ['a deep row', withRow({ depth: SIDE_LIMITS.depth + 1 })],
    ['an unknown icon', withRow({ icon: 'toString' })],
    ['three initials', withRow({ initials: 'ABC' })],
    ['a menu that is not there', withRow({ menu: 'constructor' })],
    ['an unknown mark', withRow({ end: { said: 'New', mark: 'old' } })],
    ['the same row twice', group([rows[0], rows[0]])],
    ['too many rows', group(rows)],
    ['a gap', group(Object.assign(Array(3), { 0: rows[0], 2: rows[1] }))],
    [
      'two keys for one thing',
      {
        ...LIST,
        menus: {
          a: [1, 2].map((at) => ({
            id: `${at}`,
            text: 'Delete',
            isDelete: true,
          })),
        },
      },
    ],
    [
      'a long search',
      {
        ...LIST,
        search: {
          label: 'Search',
          answers: 'a'.repeat(SIDE_LIMITS.search + 1),
        },
      },
    ],
  ];
  for (const [what, list] of wrong)
    assert.equal(sideListOf(list, 'notes'), null, what);
});

test('only what the list offers can be done', () => {
  const list = sideListOf(LIST, 'notes');
  assert.ok(list);
  const right = [
    { is: 'open', id: 'one' },
    { is: 'do', action: 'new' },
    { is: 'menu', id: 'one', action: 'delete' },
    { is: 'fold', id: 'archive', isFolded: false },
    { is: 'fold', id: 'two', isFolded: false },
    { is: 'search', text: 'kế hoạch' },
  ];
  for (const event of right) {
    assert.deepEqual(sideEventOf(event, list), event);
    // Nothing else goes along with it.
    assert.deepEqual(sideEventOf({ ...event, url: 'file:' }, list), event);
  }
  const wrong = [
    ...[null, 'open', {}, { is: 'close', id: 'one' }],
    { is: 'open', id: 'three' },
    { is: 'open', id: 'archive' },
    { is: 'open', id: ['one'] },
    { is: 'do', action: 'archive' },
    { is: 'menu', id: 'two', action: 'delete' },
    { is: 'menu', id: 'one', action: 'new' },
    { is: 'menu', id: 'one', action: 'share' },
    { is: 'fold', id: 'one', isFolded: true },
    { is: 'fold', id: 'archive', isFolded: true },
    { is: 'search', text: 7 },
  ];
  for (const event of wrong)
    assert.equal(sideEventOf(event, list), null, JSON.stringify(event));
  assert.deepEqual(sideEventOf({ is: 'search', text: 'a\u0000b' }, list), {
    is: 'search',
    text: 'a b',
  });
  assert.deepEqual(actionsOf(list, 'two'), []);
});
