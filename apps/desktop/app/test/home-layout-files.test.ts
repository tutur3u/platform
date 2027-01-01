import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileKeychain } from '../src/main/dev/key-file.ts';
import {
  EARLIER,
  layoutTable,
  type LayoutScope,
} from '../src/main/home/layout.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { yes } from './home-layout-help.ts';

const KEY = 'dev-planner-key';
const PLACES = {
  mac: {
    scope: { person: '', workspace: '', session: 'M', isHere: true },
    owner: ['local'],
  },
  account: {
    scope: { person: 'A', workspace: 'W', session: 'S' },
    owner: ['workspace', 'A', 'W'],
  },
} satisfies Record<string, { scope: LayoutScope; owner: string[] }>;
type Place = keyof typeof PLACES;
const PLACE_NAMES = Object.keys(PLACES) as Place[];
const half = (...ids: string[]) => ids.map((id) => ({ id, wide: false }));

/** A folder like that of Dev, with a real key file and made-up layouts. */
function folderOf(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'home-files-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const keys = fileKeychain(join(folder, KEY));
  const hashOf = (place: Place) =>
    createHash('sha256')
      .update(JSON.stringify(PLACES[place].owner))
      .digest('hex');
  return {
    folder,
    /** Each build since 1005 has written this record. Only its cards differ. */
    async put(place: Place, layout: unknown, change: object = {}) {
      const name = 'home-layout-' + hashOf(place);
      const record = {
        ...{ owner: hashOf(place), version: 1, id: 'made-up' },
        ...{ revision: 'r1', layout, ...change },
      };
      const sealed = await keys.encryptStringAsync(JSON.stringify(record));
      writeFileSync(join(folder, name), sealed, { mode: 0o600 });
      return name;
    },
    /** As after a start of the app. */
    open(place: Place) {
      const { scope } = PLACES[place];
      const table = layoutTable(folder, keys, () => scope);
      const ask = (name: string, data = {}) =>
        table.run(name, { session: scope.session, ...data }, yes, {} as Page);
      return {
        read: () => ask('home.layout'),
        save: (revision: string, layout: object[]) =>
          ask('home.customize', { revision, layout }),
      };
    },
    /** Every file with its bytes. */
    all: () =>
      readdirSync(folder)
        .sort()
        .map((name) => [
          name,
          readFileSync(join(folder, name)).toString('hex'),
        ]),
  };
}

const ACCOUNT = ['calendar', 'tasks', 'recent', 'habits', 'water', 'focus'];
const DRAWN = ['tasks-today', 'tasks-week', 'tasks-map', 'day-line'];
/** What a build could save, for each place. */
const BUILDS: [string, Record<Place, string[][]>][] = [
  [
    'Dev 1005 to 1010',
    {
      mac: [[], ['tasks'], ['tasks', 'calendar']],
      account: [[], ['garden'], [...ACCOUNT, 'garden']],
    },
  ],
  [
    'Dev 1011 and 1012',
    {
      mac: [[], ['week-ahead', 'tasks'], [...DRAWN, 'week-ahead', 'calendar']],
      account: [[], ['habits', 'recent'], ['garden', ...ACCOUNT]],
    },
  ],
];
for (const [build, saved] of BUILDS)
  test(`every kind of layout from ${build} opens as it was saved`, async (t) => {
    for (const place of PLACE_NAMES)
      for (const ids of saved[place]) {
        const { folder, put, open, all } = folderOf(t);
        const layout = half(...ids).map((one, at) => ({
          ...one,
          wide: at % 2 === 1,
        }));
        const name = await put(place, layout);
        const before = all();
        const bytes = readFileSync(join(folder, name));
        const home = open(place);
        assert.deepEqual(await home.read(), {
          ok: true,
          value: { layout, revision: 'r1' },
        });
        assert.deepEqual(all(), before);
        assert.ok((await home.save('r1', half('focus', 'day-line'))).ok);
        assert.deepEqual(readFileSync(join(folder, name + EARLIER)), bytes);
        const again = await open(place).read();
        assert.ok(again.ok);
        assert.deepEqual(
          (again.value as { layout: unknown }).layout,
          half('focus', 'day-line')
        );
      }
  });

/** What can be wrong with the files, and nothing of it may be repaired by Home. */
const BROKEN: Record<string, (path: string, key: string) => void> = {
  'the key is missing': (_, key) => rmSync(key),
  'the key is another one': (_, key) => writeFileSync(key, randomBytes(32)),
  'the key is cut off': (_, key) => writeFileSync(key, randomBytes(5)),
  'others may read the key': (_, key) => chmodSync(key, 0o644),
  'the layout is empty': (path) => writeFileSync(path, ''),
  'the layout is cut off': (path) =>
    writeFileSync(path, readFileSync(path).subarray(0, 40)),
  'the layout is no layout': (path) => writeFileSync(path, randomBytes(200)),
  'the layout is far too large': (path) =>
    writeFileSync(path, randomBytes(70_000)),
};
for (const [what, breakIt] of Object.entries(BROKEN))
  test(`if ${what}, Home says so and leaves every file as it is`, async (t) => {
    for (const place of PLACE_NAMES) {
      const { folder, put, open, all } = folderOf(t);
      const name = await put(place, half('tasks'));
      breakIt(join(folder, name), join(folder, KEY));
      const before = all();
      const home = open(place);
      // Not the usual cards: that would look as if the choice were lost.
      assert.equal((await home.read()).ok, false);
      for (const revision of ['r1', 'new'])
        assert.equal((await home.save(revision, half('calendar'))).ok, false);
      assert.equal((await open(place).read()).ok, false);
      assert.deepEqual(all(), before);
    }
  });

test('a record that Home does not know is refused and stays', async (t) => {
  const strange: [unknown, object][] = [
    [half('tasks'), { version: 2 }],
    [half('tasks'), { owner: 'somebody else' }],
    [half('tasks'), { revision: 7 }],
    ['tasks', {}],
  ];
  for (const place of PLACE_NAMES)
    for (const [layout, change] of strange) {
      const { put, open, all } = folderOf(t);
      await put(place, layout, change);
      const before = all();
      const home = open(place);
      assert.equal((await home.read()).ok, false);
      assert.equal((await home.save('r1', half('calendar'))).ok, false);
      assert.deepEqual(all(), before);
    }
});

test('a file that cannot be read in one place does not stop the other', async (t) => {
  const { folder, put, open } = folderOf(t);
  const broken = await put('account', half('garden'));
  await put('mac', half('tasks'));
  writeFileSync(join(folder, broken), '');
  assert.equal((await open('account').read()).ok, false);
  assert.ok((await open('mac').read()).ok);
});
