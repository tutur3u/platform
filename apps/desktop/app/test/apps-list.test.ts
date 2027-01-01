import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BAR_APPS, barAddress } from '../src/main/app-bar.ts';
import { placeOf } from '../src/main/app-place.ts';
import { appAddress } from '../src/main/apps/address.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { APP_ORIGIN } from '../src/main/config.ts';
import { decideNavigation, isFirstPartyUrl } from '../src/main/url-policy.ts';
import {
  APP_IDS,
  isAnotherHere,
  isAppId,
  needsOf,
  PART_IDS,
  TRIED_OFFLINE,
} from '../src/shared/apps/list.ts';
import {
  firstPins,
  move,
  pin,
  readPins,
  savedPins,
} from '../src/shared/apps/pins.ts';
import { findApps, findTiles, plain } from '../src/shared/apps/search.ts';
import {
  appAbout,
  appBrief,
  appName,
  briefHere,
  nameHere,
} from '../src/shared/apps/words.ts';

const ALL = [...APP_IDS, ...PART_IDS];
const WEB = ALL.filter((app) => app !== 'lumen');
/** The website has them only under a host that the window does not show. */
const BROWSER: readonly string[] = ['pay', 'inventory'];
const INSIDE = WEB.filter((app) => !BROWSER.includes(app));

test('there are 31 apps and 9 parts, each with its own name and one sentence', () => {
  assert.equal(APP_IDS.length, 31);
  assert.equal(PART_IDS.length, 9);
  for (const language of ['en', 'vi'] as const) {
    const names = ALL.map((app) => appName(app, language));
    // The part Mira is an old way to the one chat, which has its name now.
    assert.equal(appName('mira', language), appName('lumen', language));
    assert.equal(new Set(names).size, 39);
    // A page here that is another app has a name that no other app has.
    const here = APP_IDS.filter(isAnotherHere).map((app) =>
      nameHere(app, language)
    );
    assert.notEqual(nameHere('chat', language), appName('lumen', language));
    assert.equal(new Set([...names, ...here]).size, 39 + here.length);
    for (const app of ALL) {
      assert.match(appAbout(app, language), /^\p{Lu}[^.]+\.$/u);
      // It has to fit on one line of a narrow row.
      if (app === 'lumen' && language === 'vi') {
        assert.equal(appBrief(app, language), 'Trò chuyện, bản ghi và đồ thị');
        assert.equal(briefHere(app, language), 'Trò chuyện, bản ghi và đồ thị');
      } else {
        assert.match(appBrief(app, language), /^\p{Lu}[^.]{5,25}$/u, app);
        assert.match(briefHere(app, language), /^\p{Lu}[^.]{5,25}$/u, app);
      }
    }
  }
  assert.ok(!isAppId('toString'));
  assert.ok(!isAppId(['tasks']));
});

test('only apps tried with the network off are said to work on this Mac', () => {
  const here = APP_IDS.filter((app) => needsOf(app) === 'mac');
  assert.deepEqual(here, [
    'tasks',
    'habits',
    'vision',
    'calendar',
    'lumen',
    'track',
  ]);
  // None yet. Add an app here and in the list with the log of its try.
  assert.deepEqual(TRIED_OFFLINE, []);
});

test('every web app has an address the app may open', () => {
  for (const app of INSIDE)
    for (const workspace of [null, 'w1', 'a/../b?c']) {
      const address = appAddress(app, workspace);
      assert.ok(isFirstPartyUrl(address), address);
      // A strange name stays one step of the path and adds no search words.
      const { pathname, search } = new URL(address);
      assert.equal(search, '?source=sidebar-apps');
      const plainPath = new URL(appAddress(app, 'w1')).pathname;
      assert.equal(pathname.split('/').length, plainPath.split('/').length);
    }
});

const STRANGE = [
  ...['', '.', '..', '%2e%2e', 'a/../b?c', 'a b', '?x', '#y'],
  ...['//evil.example', '@evil.example', '\\\\evil.example'],
];

test('the address of every app is one of our own', () => {
  const addresses = [
    ...INSIDE.flatMap((app) =>
      [null, 'w1', ...STRANGE].map((name) => appAddress(app, name))
    ),
    ...BAR_APPS.flatMap((app) =>
      [null, 'w1', ...STRANGE].map((name) => barAddress(app, name))
    ),
  ];
  assert.ok(addresses.length > 400);
  // The first address is loaded by the app, so no navigation check sees it.
  for (const address of addresses) {
    assert.deepEqual(decideNavigation(address), {
      action: 'allow',
      url: address,
    });
    assert.equal(new URL(address).origin, APP_ORIGIN, address);
  }
});

test('Pay and Inventory have their own hosts, and only the browser opens them', () => {
  const inventory = (name: string) =>
    `https://inventory.tuturuuu.com/${name}?source=sidebar-apps`;
  assert.equal(appAddress('inventory', 'w1'), inventory('w1'));
  for (const name of [null, 'w1', ...STRANGE]) {
    const pay = 'https://pay.tuturuuu.com/dashboard?source=sidebar-apps';
    assert.equal(appAddress('pay', name), pay);
    if (name !== 'w1')
      assert.equal(appAddress('inventory', name), inventory('personal'));
    for (const app of ['pay', 'inventory'] as const) {
      const url = appAddress(app, name);
      assert.deepEqual(decideNavigation(url), { action: 'external', url });
    }
  }
});

test('a workspace with a strange name is the personal one', () => {
  for (const app of WEB)
    for (const workspace of STRANGE)
      assert.equal(
        new URL(appAddress(app, workspace)).href,
        new URL(appAddress(app, 'personal')).href,
        `${app} ${workspace}`
      );
  assert.match(appAddress('chat', 'My-team_2'), /\/chat\/My-team_2\?/);
  // Notes is a page of the workspace on the website.
  assert.match(appAddress('notes', 'w1'), /\.com\/w1\/notes\?/);
});

test('the apps that were in the bar open where they did', () => {
  for (const app of BAR_APPS)
    if (isAppId(app))
      assert.equal(appAddress(app, 'w1'), barAddress(app, 'w1'));
});

test('the page of an app is not taken for a workspace', () => {
  for (const app of INSIDE) {
    const workspace = placeOf(appAddress(app, 'w1'))?.workspace;
    assert.ok(workspace === 'w1' || workspace === null, `${app} ${workspace}`);
  }
});

test('every app of the website’s list that has no row is found by its name', () => {
  const opens: Record<string, string> = {
    // Their home, until they have a page of their own.
    Hive: '/worlds',
    Mind: '/worlds',
    Parley: '/parley',
    Lettin: '/lettin/w1',
    // These two have another name here.
    Rewise: '/mira',
    Documents: '/docs/w1',
  };
  for (const language of ['en', 'vi'] as const)
    for (const [name, path] of Object.entries(opens)) {
      const [app] = findApps(name, language);
      assert.ok(app && app !== 'lumen', name);
      assert.equal(new URL(appAddress(app, 'w1')).pathname, path);
    }
});

test('search finds names first, without accents and in both languages', () => {
  assert.equal(plain('  Đi Họp '), 'di hop');
  assert.deepEqual(
    findApps('  ', 'en'),
    APP_IDS.filter((app) => app !== 'git')
  );
  for (const language of ['en', 'vi'] as const)
    for (const phrase of [
      'Track',
      'Time Tracker',
      'Pomodoro',
      'Theo dõi thời gian',
      'cham gio',
    ])
      assert.equal(findApps(phrase, language)[0], 'track');
  assert.equal(findApps('cal', 'en')[0], 'calendar');
  assert.equal(findApps('lich', 'vi')[0], 'calendar');
  assert.equal(findApps('calendar', 'vi')[0], 'calendar');
  assert.equal(findApps('studio', 'en')[0], 'ai');
  // Lumen's few words name notes too; the app of that name comes first.
  assert.equal(findApps('notes', 'en')[0], 'notes');
  assert.equal(findApps('ghi chu', 'vi')[0], 'notes');
  assert.deepEqual(findApps('qr codes', 'en'), ['tools']);
  assert.deepEqual(findApps('no such app', 'en'), []);
  // A part is found by its name, and never by a word about it.
  for (const part of PART_IDS)
    for (const language of ['en', 'vi'] as const)
      assert.equal(
        findApps(appName(part, 'en'), language)[0],
        part === 'mira' ? 'lumen' : part
      );
  // The one chat is found by its name and by the old one.
  for (const language of ['en', 'vi'] as const)
    for (const name of ['Mira', 'Lumen', 'Ask Mira', 'Hỏi Mira'])
      assert.equal(findApps(name, language)[0], 'lumen', name);
  for (const language of ['en', 'vi'] as const)
    for (const query of ['Research', 'Nghiên cứu', 'nghien cuu']) {
      const matches = findApps(query, language);
      assert.equal(matches[0], 'research');
      assert.ok(matches.includes('lumen'));
    }
  assert.ok(!findApps('ai', 'en').includes('mira'));
  // Only the Apps page has a tile of its own for the app that is another one here.
  assert.deepEqual(findTiles('ask lumen', 'en')[0], {
    app: 'lumen',
    isHere: false,
  });
  for (const [typed, language] of [
    ['gian hang', 'vi'],
    ['edufest', 'en'],
    ['booths', 'en'],
    ['EduFest', 'vi'],
  ] as const)
    assert.deepEqual(findTiles(typed, language)[0], {
      app: 'worlds',
      isHere: false,
    });
  assert.deepEqual(findTiles('team', 'en')[0], { app: 'chat', isHere: false });
  assert.ok(!findApps('ask lumen', 'en').includes('chat'));
  // The name wins over a word in the sentence of another app.
  assert.equal(findApps('mail', 'en')[0], 'mail');
});

const OLD_OUT = ['tasks', 'calendar', 'lumen'];
const OLD_IN = [
  ...OLD_OUT,
  ...['chat', 'meet', 'mail', 'drive', 'docs', 'contacts', 'finance', 'forms'],
];

test('the bar starts with Tasks and Calendar, with and without an account', () => {
  const two = ['tasks', 'calendar'];
  assert.deepEqual(firstPins(), { out: two, in: two });
});

test('an old bar that nobody changed starts again, a changed one stays', () => {
  const first = firstPins();
  assert.deepEqual(readPins({ out: OLD_OUT, in: OLD_IN }), first);
  // One side was changed. The other stands in the file without a choice.
  assert.deepEqual(readPins({ out: OLD_OUT, in: ['chat'] }), {
    out: first.out,
    in: ['chat'],
  });
  const changed = [
    OLD_IN.filter((app) => app !== 'forms'),
    [...OLD_IN.filter((app) => app !== 'chat'), 'notes'],
    ['calendar', 'tasks', ...OLD_IN.slice(2)],
    ['notes', ...OLD_IN],
    [],
  ];
  for (const list of changed)
    assert.deepEqual(readPins({ out: [], in: list }), { out: [], in: list });
  for (const list of [
    ['tasks', 'calendar'],
    ['calendar', 'tasks', 'lumen'],
    ['notes', ...OLD_OUT],
    [],
  ])
    assert.deepEqual(readPins({ out: list, in: [] }), { out: list, in: [] });
});

test('who only added apps to the old bar keeps those they added', () => {
  assert.deepEqual(
    readPins({
      out: [...OLD_OUT, 'chat'],
      in: [...OLD_IN, 'notes', 'evil', 'git'],
    }),
    {
      out: ['tasks', 'calendar', 'lumen'],
      in: ['tasks', 'calendar', 'notes', 'git'],
    }
  );
  // In a newer file the same list was chosen as a whole.
  const chosen = { out: [...OLD_OUT, 'chat'], in: [...OLD_IN, 'notes'] };
  assert.deepEqual(readPins({ since: 3, ...chosen }), chosen);
});

test('who chooses exactly the old bar now, keeps it', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'pins-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'bar.json');
  // An older app wrote it. The new start is not saved before a change.
  const old = JSON.stringify({ out: OLD_OUT, in: OLD_IN });
  writeFileSync(path, old);
  const file = new PinFile(path);
  assert.deepEqual(file.all, firstPins());
  assert.equal(readFileSync(path, 'utf8'), old);
  file.pin('out', 'lumen', true);
  assert.deepEqual(file.list('out'), OLD_OUT);
  assert.deepEqual(new PinFile(path).all, file.all);
});

test('a pin shows on both sides, removing one changes only this side', () => {
  const first = firstPins();
  const added = pin(first, 'out', 'chat', true);
  assert.deepEqual(added.out, ['tasks', 'calendar', 'chat']);
  assert.deepEqual(added.in, added.out);
  assert.deepEqual(pin(added, 'out', 'chat', true), added);
  const removed = pin(added, 'out', 'chat', false);
  assert.deepEqual(removed, { out: first.out, in: added.in });
  assert.deepEqual(firstPins(), first);
});

test('a pinned app moves to any place, and only a pinned one', () => {
  const pins = pin(firstPins(), 'out', 'lumen', true);
  assert.deepEqual(move(pins, 'out', 'lumen', 0).out, [
    'lumen',
    'tasks',
    'calendar',
  ]);
  assert.deepEqual(move(pins, 'out', 'tasks', 1).out, [
    'calendar',
    'tasks',
    'lumen',
  ]);
  assert.equal(move(pins, 'out', 'tasks', 99).out.at(-1), 'tasks');
  assert.equal(move(pins, 'out', 'lumen', -5).out[0], 'lumen');
  assert.equal(move(pins, 'out', 'chat', 0), pins);
  assert.equal(move(pins, 'out', 'tasks', Number.NaN), pins);
});

test('a strange file cannot put anything else in the bar', () => {
  assert.deepEqual(readPins(null), firstPins());
  assert.deepEqual(readPins({ out: 'tasks', in: [] }), {
    out: firstPins().out,
    in: [],
  });
  assert.deepEqual(
    readPins({ out: ['git', 'git', 'evil', 7, '__proto__'], in: ['tasks'] }),
    { out: ['git'], in: ['tasks'] }
  );
});

test('the bar is remembered on this Mac, also after a damaged file', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'pins-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'bar.json');
  let changes = 0;
  const file = new PinFile(path, () => {
    changes += 1;
  });
  file.pin('out', 'tasks', true);
  assert.equal(changes, 0);
  assert.deepEqual(readdirSync(folder), []);
  file.pin('out', 'mail', true);
  file.move('out', 'mail', 0);
  assert.equal(changes, 2);
  assert.equal(new PinFile(path).list('out')[0], 'mail');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, 'utf8'))), [
    'since',
    'out',
    'in',
  ]);
  writeFileSync(path, '{"out":["ma');
  assert.deepEqual(new PinFile(path).list('out'), firstPins().out);
});

test('a bar that cannot be saved still changes until the app closes', () => {
  const file = new PinFile('/no/such/folder/bar.json');
  file.pin('out', 'mail', true);
  assert.equal(file.list('out').at(-1), 'mail');
});

/** The lines that a text needs when each has room for so many letters. */
function linesOf(text: string, room: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`;
    if (lines.length && longer.length <= room) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

test('no name and no description is too long for its tile', () => {
  // The narrowest tile has room for 17 letters: one line of the name, two of the description.
  const ROOM = 17;
  const fits = (text: string, most: number) =>
    linesOf(text, ROOM).length <= most &&
    linesOf(text, ROOM).every((line) => line.length <= ROOM);
  assert.equal(fits('Tables and numbers', 1), false);
  assert.equal(fits('Tables and numbers', 2), true);
  assert.equal(fits('Tables and numbers for everybody', 2), false);
  for (const language of ['en', 'vi'] as const)
    for (const app of ALL) {
      for (const name of [appName(app, language), nameHere(app, language)])
        assert.ok(fits(name, 1), name);
      for (const brief of [appBrief(app, language), briefHere(app, language)])
        assert.ok(fits(brief, 2), brief);
    }
});

test('a Track pin survives reopening on either side', () => {
  for (const side of ['in', 'out'] as const) {
    const pins = pin(firstPins(), side, 'track', true);
    assert.deepEqual(readPins(JSON.parse(savedPins(pins)))[side], [
      ...firstPins()[side],
      'track',
    ]);
  }
});
