import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3-multiple-ciphers';
import type { LumenHost, Question } from '../src/main/lumen/lumen.ts';
import { createBring } from '../src/main/takeover/bring.ts';
import type { Takeover } from '../src/main/takeover/takeover.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';
import { aFolder, aProgram, isRunning, until } from './lumen-help.ts';
import {
  aDatabase,
  aHome,
  aLumen,
  aNote,
  aTakeover,
  valueIn,
} from './takeover-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
/** The sessions that Lumen's pages had. */
const partitions: string[] = [];
session.fromPartition = (name) => {
  partitions.push(name);
  return own;
};
/** How often what a page left in memory was cleared. */
const cleared = { count: 0 };
/** The choices that Lumen's page keeps in the browser. */
const choices = {
  /** What was to be cleared, each time. */
  asked: [] as unknown[],
  saved: 0,
  work: async () => {},
};
Object.assign(own, {
  async clearStorageData(only?: object) {
    if (!only) {
      cleared.count += 1;
      return;
    }
    choices.asked.push([partitions.at(-1), only]);
    await choices.work();
  },
  flushStorageData() {
    choices.saved += 1;
  },
});
const { createLumen } = await import('../src/main/lumen/lumen.ts');
const noWindows = { skip: process.platform === 'win32' };

/** What Lumen's page answers to the app's two questions. */
const page = { typed: false, working: false as boolean | null };

function aHost(t: test.TestContext, more: Partial<LumenHost> = {}) {
  const asked: Question[] = [];
  const links: string[] = [];
  const answer = { button: 0 };
  const folder = join(aFolder(t), 'Lumen');
  const checks = { count: 0, why: null as string | null };
  const lumen = createLumen({
    folder,
    engine: aProgram(t),
    language: 'en',
    keychain: false,
    async refused() {
      checks.count += 1;
      return checks.why;
    },
    openLink: (url) => links.push(url),
    async ask(question) {
      asked.push(question);
      return answer.button;
    },
    askNow(question) {
      asked.push(question);
      return answer.button;
    },
    changed() {
      // What this stand-in for a page of Electron lacks.
      const contents = seen.contents.at(-1);
      if (!contents) return;
      Object.assign(contents.navigationHistory, { clear() {} });
      Object.assign(contents, {
        executeJavaScript: async (code: string) =>
          code.includes('lumenOccupied') ? page.working : page.typed,
      });
    },
    ...more,
  });
  t.after(() => lumen.close());
  Object.assign(page, { typed: false, working: false });
  return { lumen, asked, links, answer, folder, checks };
}
const contentsOf = () => seen.contents.at(-1) as FakeContents;
const pidIn = (folder: string): number =>
  JSON.parse(readFileSync(join(folder, 'data/lumen.pid'), 'utf8')).pid;
type Answer = { cancel?: boolean; redirectURL?: string };
const answerTo = (url: string, resourceType = 'xhr', method = 'GET') =>
  new Promise<Answer>((resolve) =>
    own.webRequest.ask?.({ url, resourceType, method }, resolve)
  );
const cancelled = async (url: string, resourceType?: string) =>
  (await answerTo(url, resourceType)).cancel === true;

test(
  'nothing starts before Lumen is opened, and closing ends all',
  noWindows,
  async (t) => {
    const { lumen, folder } = aHost(t);
    assert.equal(lumen.state, 'closed');
    assert.equal(lumen.view, null);
    assert.equal(existsSync(folder), false);
    await Promise.all([lumen.open(), lumen.open()]);
    assert.equal(lumen.state, 'open');
    const pid = pidIn(folder);
    await lumen.close();
    assert.equal(lumen.state, 'closed');
    assert.equal(lumen.view, null);
    assert.equal(isRunning(pid), false);
    await lumen.open();
    assert.equal(lumen.state, 'open');
  }
);

const soon = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
/** The button on a page of the app itself. */
const again = () => {
  const contents = contentsOf();
  contents.ipc.emit('lumen:again', { senderFrame: contents.mainFrame });
};
const becomes = async (lumen: { state: string }, state: string) => {
  while (lumen.state !== state) await soon();
};

test('without a clear yes there is no engine, and the page says why', async (t) => {
  for (const [refused, says] of [
    [async () => 'arguments', /unusual way/],
    [async () => Promise.reject(new Error('no answer')), /unusual way/],
    [async () => 'source', /cannot protect your own files/],
  ] as const) {
    const { lumen, folder } = aHost(t, { refused });
    await lumen.open();
    assert.equal(lumen.state, 'failed');
    assert.equal(existsSync(folder), false);
    await soon();
    const url = decodeURIComponent(contentsOf().url);
    assert.match(url, says);
    assert.match(url, /made-up samples only/);
  }
});

/** Copies nothing, as after "Not now". */
const aTakeoverThatWaits = () =>
  ({
    isPlaced: false,
    isLeft: true,
    recover() {},
    opened: () => null,
    prepare: async () => null,
  }) as unknown as Takeover;

test(
  'data in the separate Lumen app is named before an empty start here',
  noWindows,
  async (t) => {
    const { lumen, folder } = aHost(t, { takeover: aTakeoverThatWaits() });
    await lumen.open();
    assert.equal(lumen.state, 'failed');
    assert.equal(lumen.error, 'apart');
    // Whoever leaves now has started nothing and is told again next time.
    assert.equal(existsSync(folder), false);
    await soon();
    const url = decodeURIComponent(contentsOf().url);
    assert.match(url, /“Copy data from Lumen…” in the File menu/);
    assert.match(url, /open Lumen here first and add anything, you can’t copy it any more/);
    assert.match(url, /<button>Open Lumen here anyway<\/button>/);
    again();
    await becomes(lumen, 'open');
    assert.ok(isRunning(pidIn(folder)));
    await lumen.close();
    await lumen.open();
    assert.equal(lumen.state, 'open');
  }
);

test('nobody is told so before the other refusals', async (t) => {
  const refused = async () => 'arguments';
  const { lumen } = aHost(t, { takeover: aTakeoverThatWaits(), refused });
  await lumen.open();
  assert.equal(lumen.error, 'refused');
});

test(
  'then only samples open, in a folder that goes again',
  noWindows,
  async (t) => {
    const { lumen, folder, checks } = aHost(t, { keychain: true });
    checks.why = 'arguments';
    await lumen.open();
    assert.equal(lumen.state, 'failed');
    const contents = contentsOf();
    assert.equal(partitions.at(-1), 'persist:lumen');
    await soon();
    again();
    await becomes(lumen, 'open');
    // Its looks and layouts are not kept either.
    assert.equal(partitions.at(-1), 'lumen-samples');
    assert.equal(contents.destroyed, true);
    assert.equal(existsSync(join(folder, 'data')), false);
    const own = join(folder, 'samples-only');
    const pid = pidIn(own);
    const at = new URL(contentsOf().url).origin;
    const { env } = await (
      await fetch(`${at}/api/meta`, {
        headers: { 'x-lumen-token': 'a'.repeat(43) },
      })
    ).json();
    assert.equal(env.LUMEN_KEYCHAIN, 'off');
    assert.equal(env.HOME, own);

    for (const path of [
      'samples/hotel/load',
      'samples/download',
      'chat',
      'chat/1/send',
      'chat/1/seen',
      'chat/1/turns/2/shown',
      'mind/settings',
      'guide/setup',
      'preferences',
      'not-here',
    ])
      assert.deepEqual(
        await answerTo(`${at}/api/${path}`, 'xhr', 'POST'),
        {},
        path
      );
    for (const path of [
      'keys/openai',
      'keys/openai/slots',
      'key-store',
      'chat-files',
      'mind/sources',
      'mind/sources/upload',
      'mind/files',
      'data/raw',
      'collections/1/records',
      'samples/save',
      'settings',
      'local-providers/ollama',
      'workspaces',
    ])
      for (const method of ['POST', 'PUT', 'PATCH'])
        assert.deepEqual(
          await answerTo(`${at}/api/${path}`, 'xhr', method),
          // An address that the engine doesn't have, and which then passes.
          {
            redirectURL: `${at}/api/not-here`,
          },
          path
        );

    assert.equal(await lumen.mayClose(), true);
    await lumen.close();
    assert.equal(isRunning(pid), false);
    assert.equal(existsSync(own), false);
    assert.equal(cleared.count, 1);
  }
);

test(
  'trying again at once waits for the engine before',
  noWindows,
  async (t) => {
    // It needs a moment to close its database, and says when it has.
    const slow = readFileSync(
      join(dirname(aProgram(t)), 'stand-in.cjs'),
      'utf8'
    ).replace(
      "if (process.env.STUBBORN) process.on('SIGTERM', () => {});",
      `process.on('SIGTERM', () => setTimeout(() => {
          writeFileSync(join(home, '..', '..', 'closed-' + process.pid), '');
          process.exit();
        }, 700));`
    );
    const { lumen, folder, checks } = aHost(t, { engine: aProgram(t, slow) });
    const breaks = async (home: string) => {
      const pid = pidIn(home);
      contentsOf().emit('render-process-gone');
      assert.equal(lumen.error, 'page');
      await soon();
      again();
      return () =>
        assert.ok(existsSync(join(home, '..', `closed-${pid}`)), 'cut off');
    };
    await lumen.open();
    const closed = await breaks(folder);
    await becomes(lumen, 'open');
    closed();
    await lumen.close();

    checks.why = 'arguments';
    await lumen.open();
    await soon();
    again();
    await becomes(lumen, 'open');
    const passing = join(folder, 'samples-only');
    await breaks(passing);
    while (lumen.error !== 'refused') await soon();
    await soon();
    again();
    await becomes(lumen, 'open');
    await soon(1_500);
    assert.equal(lumen.state, 'open');
    assert.ok(isRunning(pidIn(passing)));
  }
);

test(
  'samples that cannot be removed keep nobody from own files',
  { skip: noWindows.skip || process.getuid?.() === 0 },
  async (t) => {
    const { lumen, folder, checks } = aHost(t);
    checks.why = 'arguments';
    await lumen.open();
    await soon();
    again();
    await becomes(lumen, 'open');
    const stuck = join(folder, 'samples-only', 'stuck');
    mkdirSync(join(stuck, 'inside'), { recursive: true });
    chmodSync(stuck, 0o500);
    try {
      await lumen.close();
      assert.equal(lumen.state, 'closed');
      assert.ok(existsSync(stuck));
      checks.why = null;
      await lumen.open();
      assert.equal(lumen.state, 'open');
    } finally {
      chmodSync(stuck, 0o700);
    }
  }
);

test(
  'samples that a killed app left are gone at the next start',
  noWindows,
  async (t) => {
    const { lumen, folder } = aHost(t);
    const left = join(folder, 'samples-only', 'data');
    mkdirSync(left, { recursive: true });
    await lumen.open();
    assert.equal(lumen.state, 'open');
    assert.equal(existsSync(join(folder, 'samples-only')), false);
  }
);

test(
  'the check comes before the engine, its page and every own file',
  noWindows,
  async (t) => {
    const { lumen, folder, checks } = aHost(t);
    await lumen.open();
    assert.equal(checks.count, 2);
    const pid = pidIn(folder);
    const at = new URL(contentsOf().url).origin;
    const send = async () =>
      (await answerTo(`${at}/api/keys/openai`, 'xhr', 'PUT')).cancel === true;
    assert.equal(await send(), false);
    assert.equal(checks.count, 2);
    // Somebody changed the app's files while it was open.
    checks.why = 'signature';
    const { now } = Date;
    t.after(() => {
      Date.now = now;
    });
    Date.now = () => now() + 11 * 60_000;
    // A busy computer is no reason to lose text, so the next change asks again.
    for (const [why, count] of [
      ['slow', 3],
      ['unknown', 4],
      // Also said when the system does not name the command line in time.
      ['arguments', 5],
    ] as const) {
      checks.why = why;
      assert.equal(await send(), false);
      assert.equal(checks.count, count);
      assert.equal(lumen.state, 'open');
    }
    checks.why = 'signature';
    assert.equal(await cancelled(`${at}/api/meta`), false);
    assert.equal(await send(), true);
    Date.now = now;
    while (isRunning(pid)) await soon();
    assert.equal(lumen.state, 'failed');
    assert.equal(lumen.error, 'refused');
  }
);

test(
  'a page that asks for the check too late does not open',
  noWindows,
  async (t) => {
    let count = 0;
    const { lumen, folder } = aHost(t, {
      refused: async () => (++count === 1 ? null : 'signature'),
    });
    await lumen.open();
    assert.equal(count, 2);
    assert.equal(lumen.error, 'refused');
    assert.doesNotMatch(contentsOf().history.join(' '), /token=/);
    while (isRunning(pidIn(folder))) await soon();
  }
);

test(
  'other Lumens on this computer are never looked for',
  noWindows,
  async (t) => {
    const { lumen } = aHost(t);
    await lumen.open();
    const at = new URL(contentsOf().url).origin;
    for (const more of ['', '?x=1', '#x'])
      assert.deepEqual(
        await answerTo(`${at}/api/other-data${more}`),
        { redirectURL: `${at}/api/meta` },
        more
      );
  }
);

test(
  'another project does not cost unsaved text without a question',
  noWindows,
  async (t) => {
    const { lumen, asked, answer } = aHost(t);
    await lumen.open();
    const contents = contentsOf();
    contents.unsaved = true;
    assert.equal(contents.mayLeave(), false);
    answer.button = 1;
    assert.equal(contents.mayLeave(), true);
    assert.equal(asked.length, 2);
  }
);

test(
  'a crash of the engine is said, and Lumen opens again',
  noWindows,
  async (t) => {
    const { lumen, folder } = aHost(t);
    await lumen.open();
    process.kill(pidIn(folder), 'SIGKILL');
    while ((lumen.state as string) !== 'failed')
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(lumen.error, 'stopped');
    const contents = contentsOf();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.match(decodeURIComponent(contents.url), /stopped unexpectedly/);
    // Only the app's own page may ask for another start.
    contents.ipc.emit('lumen:again', { senderFrame: { url: contents.url } });
    assert.equal(lumen.state, 'failed');
    contents.ipc.emit('lumen:again', { senderFrame: contents.mainFrame });
    while ((lumen.state as string) !== 'open')
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(lumen.error, null);
  }
);

test('an engine that does not start is said', noWindows, async (t) => {
  const { lumen } = aHost(t, { engine: aProgram(t, 'process.exit(1)') });
  await lumen.open();
  assert.equal(lumen.state, 'failed');
  assert.equal(lumen.error, 'not-started');
});

test('a lost database is said as what it is', noWindows, async (t) => {
  for (const [language, title, inPlace, copyFirst, anew] of [
    [
      'en',
      /database is missing or empty/,
      /still in place/,
      /first copy the whole folder .+ Then move “lumen\.db-wal”/,
      /begin anew, quit Tuturuuu and move the whole folder “Lumen\/data”/,
    ],
    [
      'vi',
      /Không tìm thấy cơ sở dữ liệu/,
      /vẫn ở nguyên chỗ cũ/,
      /trước khi làm bất cứ việc gì khác, hãy sao chép cả thư mục .+ hãy chuyển “lumen\.db-wal”/,
      /từ đầu, hãy thoát Tuturuuu rồi chuyển cả thư mục “Lumen\/data”/,
    ],
  ] as const) {
    const { lumen } = aHost(t, {
      language,
      engine: aProgram(t, 'process.exit(74)'),
    });
    await lumen.open();
    assert.equal(lumen.state, 'failed');
    assert.equal(lumen.error, 'no-database');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const said = decodeURIComponent(contentsOf().url);
    assert.match(said, title);
    assert.doesNotMatch(said, inPlace);
    assert.match(
      said,
      /“~\/Library\/Application Support\/Tuturuuu Desktop\/Lumen\/data”/
    );
    assert.match(said, copyFirst);
    // Each way to go on has a paragraph of its own.
    assert.equal(said.split('<p>').length - 1, 4);
    // The engine refuses, so this is the only way on without the file.
    assert.match(said, anew);
    await lumen.close();
  }
});

test('a failed start waits for the reason', noWindows, async (t) => {
  const engine = join(aFolder(t), 'lumen');
  // Its output ends without a number, and the program itself only later.
  writeFileSync(engine, '#!/bin/sh\nexec >&-\nsleep 1\nexit 74\n');
  chmodSync(engine, 0o700);
  const { lumen } = aHost(t, { engine });
  await lumen.open();
  assert.equal(lumen.state, 'failed');
  assert.equal(lumen.error, 'no-database');
});

test('closing during the start leaves nothing', noWindows, async (t) => {
  const { lumen, folder } = aHost(t);
  const opening = lumen.open();
  await new Promise((resolve) => setTimeout(resolve, 60));
  await lumen.close();
  await opening;
  assert.equal(lumen.state, 'closed');
  if (existsSync(join(folder, 'data/lumen.pid')))
    assert.equal(isRunning(pidIn(folder)), false);
});

test('unsaved text and running work are asked about', noWindows, async (t) => {
  const { lumen, asked, answer } = aHost(t);
  assert.equal(await lumen.mayClose(), true);
  await lumen.open();
  assert.equal(await lumen.mayClose(), true);
  assert.equal(asked.length, 0);
  page.typed = true;
  assert.equal(await lumen.mayClose(), false);
  page.working = true;
  answer.button = 1;
  assert.equal(await lumen.mayClose(), true);
  page.typed = false;
  answer.button = 0;
  assert.equal(await lumen.mayClose(), false);
  assert.deepEqual(
    asked.map(({ message, buttons }) => [message, buttons[0]]),
    [
      ['Some text in Lumen is not saved yet.', 'Go back'],
      [
        'Some text in Lumen is not saved yet, and Lumen is still working.',
        'Go back',
      ],
      ['Lumen is still working.', 'Go back'],
    ]
  );
  // A page that hangs does not keep the app open.
  page.working = null;
  assert.equal(await lumen.mayClose(), true);
});

test('Lumen loads its engine and nothing else', noWindows, async (t) => {
  const { lumen, links } = aHost(t);
  const engine = 'http://127.0.0.1:50000';
  assert.equal(own.webRequest.ask ? await cancelled(engine) : true, true);
  await lumen.open();
  const contents = contentsOf();
  const at = new URL(contents.url).origin;
  assert.equal(await cancelled(`${at}/api/meta`), false);
  assert.equal(await cancelled(`blob:${at}/x`), false);
  const port = Number(new URL(at).port);
  const others = [
    'https://tuturuuu.com/',
    'https://example.com/x.js',
    `http://127.0.0.1:${port - 1}/`,
    `http://localhost:${port}/`,
    `http://user:secret@127.0.0.1:${port}/`,
    `ws://127.0.0.1:${port}/`,
    `https://127.0.0.1:${port}/`,
    'file:///etc/passwd',
    'data:text/html,x',
  ];
  for (const url of others) {
    assert.equal(await cancelled(url), true, url);
    assert.equal(await cancelled(url, 'mainFrame'), true, url);
    for (const name of [
      'will-navigate',
      'will-frame-navigate',
      'will-redirect',
    ]) {
      let stopped = false;
      const preventDefault = () => {
        stopped = true;
      };
      contents.emit(name, { url, preventDefault });
      assert.equal(stopped, true, `${name} ${url}`);
    }
  }
  const open = contents.newWindow as unknown as (o: { url: string }) => object;
  for (const url of [
    'https://example.com/',
    'http://example.com/',
    'file:///x',
  ])
    assert.deepEqual(open({ url }), { action: 'deny' });
  assert.deepEqual(links, ['https://example.com/']);

  assert.equal(own.allows.check(), false);
  assert.equal(own.allows.device(), false);
  type Ask = (
    who: unknown,
    name: string,
    reply: (yes: boolean) => void,
    details: object
  ) => void;
  const allowed = (name: string, who: unknown, url = `${at}/`, main = true) => {
    let said: boolean | null = null;
    (own.allows.request as unknown as Ask)(
      who,
      name,
      (yes) => {
        said = yes;
      },
      { requestingUrl: url, isMainFrame: main }
    );
    return said;
  };
  assert.equal(allowed('clipboard-sanitized-write', contents), true);
  assert.equal(allowed('clipboard-sanitized-write', {}), false);
  assert.equal(allowed('clipboard-sanitized-write', contents, 'null'), false);
  assert.equal(
    allowed('clipboard-sanitized-write', contents, `${at}/`, false),
    false
  );
  for (const name of ['media', 'clipboard-read', 'geolocation', 'fullscreen'])
    assert.equal(allowed(name, contents), false, name);

  // Once it is closed, that address is as foreign as any other.
  await lumen.close();
  assert.equal(await cancelled(`${at}/api/meta`), true);
});

test('no website page gets a word of Lumen', () => {
  for (const name of [
    'preload.cts',
    'webrtc-guard.cts',
    'bar.cts',
    'this-mac.cts',
  ])
    assert.doesNotMatch(
      readFileSync(new URL(`../src/preload/${name}`, import.meta.url), 'utf8'),
      /lumenFiles|lumenDesktop|lumen:/,
      name
    );
});

test(
  'another colour does not stop a page that is loading',
  noWindows,
  async (t) => {
    const { lumen } = aHost(t);
    const opened = lumen.open();
    while (!lumen.view) await null;
    const contents = contentsOf();
    const load = contents.loadURL.bind(contents);
    let count = 0;
    contents.loadURL = (url) => {
      const loaded = load(url);
      if (url.includes('#token=')) {
        count += 1;
        lumen.setColour('#123456');
      }
      return loaded;
    };
    await opened;
    await soon();
    assert.equal(count, 1);
    assert.equal(lumen.state, 'open');
    assert.equal(new URL(contents.url).protocol, 'http:');
  }
);

const onAMac = { skip: process.platform !== 'darwin' };
const shownText = async () => {
  await soon();
  return decodeURIComponent(contentsOf().url);
};

test('Lumen opens with the data of the separate one', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder } = aTakeover(home);
  const { lumen, asked } = aHost(t, { takeover, folder });
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(takeover.isPlaced, false);
  assert.match(asked[0]?.message ?? '', /now in Tuturuuu/);
  const count = 'SELECT count(*) FROM records';
  assert.equal(valueIn(join(folder, 'data'), count), 3);
});

const ONLY_CHOICES = ['persist:lumen', { storages: ['localstorage'] }];
const noChoices = (t: test.TestContext, work = async () => {}) => {
  Object.assign(choices, { asked: [], saved: 0, work });
  t.after(() => {
    choices.work = async () => {};
  });
};

test('choices stay when nothing is copied', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder, answer } = aTakeover(home);
  const { lumen } = aHost(t, { takeover, folder });
  noChoices(t);
  answer.button = 0;
  await lumen.open();
  assert.equal(lumen.error, 'apart');
  await soon();
  again();
  await becomes(lumen, 'open');
  assert.deepEqual(choices.asked, []);
});

test('a copy gets no choice made here before', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder, asked } = aTakeover(home);
  const { lumen } = aHost(t, { takeover, folder });

  // Lumen is closed while they are cleared, so nobody has seen the copy.
  let closing: Promise<void> | null = null;
  noChoices(t, async () => {
    assert.equal(takeover.isPlaced, true);
    closing ??= lumen.close();
  });
  await lumen.open();
  await closing;
  assert.equal(lumen.state, 'closed');
  assert.equal(takeover.isPlaced, false);
  assert.deepEqual(choices.asked, [ONLY_CHOICES]);

  // So the next opening asks, copies and clears again.
  let isInTime = false;
  choices.work = async () => {
    isInTime = takeover.isPlaced;
  };
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(asked.length, 2);
  assert.equal(isInTime, true);
  assert.equal(choices.asked.length, 2);
  assert.equal(choices.saved, 2);

  // From now on they belong to the copy.
  await lumen.close();
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(choices.asked.length, 2);
});

test('choices that can not be cleared stop no copy', onAMac, async (t) => {
  const said: unknown[] = [];
  t.mock.method(console, 'warn', (line: unknown) => said.push(line));
  for (const work of [
    async () => Promise.reject(new Error('/a/path')),
    () => new Promise<void>(() => {}),
  ]) {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder } = aTakeover(home);
    const { lumen } = aHost(t, { takeover, folder });
    noChoices(t, work);
    await lumen.open();
    assert.equal(lumen.state, 'open');
    assert.equal(takeover.isPlaced, false);
    assert.equal(choices.asked.length, 1);
    await lumen.close();
  }
  const line = '[lumen] Choices from before the copy could not be cleared';
  assert.deepEqual(said, [line, line]);
});

test('closing Lumen does not wait for an answer', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder } = aTakeover(home);
  const answers: ((button: number) => void)[] = [];
  const ask = () => new Promise<number>((resolve) => answers.push(resolve));
  const { lumen } = aHost(t, { takeover, folder, ask });
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(answers.length, 1);
  await lumen.close();
  assert.equal(lumen.state, 'closed');

  // Nobody has read it, so it is said again. The old window counts no more.
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(answers.length, 2);
  answers[0]?.(0);
  await soon();
  assert.notEqual(takeover.opened(), null);
  answers[1]?.(0);
  await soon();
  assert.equal(takeover.opened(), null);
});

test('closing Lumen ends a question before the copy', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder, asked, answer, orders } = aTakeover(home);
  const late = Promise.withResolvers<number>();
  answer.button = late.promise;
  const { lumen } = aHost(t, { takeover, folder });
  const opening = lumen.open();
  while (asked.length === 0) await soon();
  await lumen.close();
  await opening;
  assert.equal(lumen.state, 'closed');
  // The question goes from the screen, and a late answer counts no more.
  assert.equal(answer.signal?.aborted, true);
  late.resolve(1);
  await soon();
  assert.equal(orders.length, 0);
  assert.equal(existsSync(join(folder, 'data')), false);
  // Nobody has said "Not now", so the next opening asks again.
  answer.button = 1;
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(asked.length, 2);
  assert.equal(orders.length, 1);
});

test(
  'after a lost database Lumen begins anew only with a yes',
  onAMac,
  async (t) => {
    const { takeover, folder, asked, answer } = aTakeover(aHome(t));
    const data = join(folder, 'data');
    mkdirSync(data);
    // Lumen itself goes by other names, and would begin anew without a word.
    writeFileSync(join(data, 'logs.db'), 'x');
    const { lumen } = aHost(t, { takeover, folder });
    noChoices(t);
    answer.button = 0;
    await lumen.open();
    assert.equal(lumen.state, 'failed');
    assert.equal(lumen.error, 'copy-lost');
    const said = await shownText();
    assert.match(said, /database in Tuturuuu is missing.*Try again/s);
    assert.deepEqual(readdirSync(data), ['logs.db']);

    // Closed while the question is there.
    answer.button = new Promise<number>(() => {});
    const opening = lumen.open();
    while (asked.length < 2) await soon();
    await lumen.close();
    await opening;
    assert.equal(lumen.state, 'closed');
    assert.deepEqual(readdirSync(data), ['logs.db']);

    answer.button = 1;
    await lumen.open();
    assert.equal(lumen.state, 'open');
    assert.equal(asked.length, 3);
    assert.equal(readFileSync(join(data, 'logs.db'), 'utf8'), 'x');
    assert.deepEqual(choices.asked, []);
  }
);

test(
  'after "Not now" an empty start is named, and the copy still works',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked, answer } = aTakeover(home);
    const { lumen } = aHost(t, { takeover, folder });
    answer.button = 0;
    await lumen.open();
    assert.equal(lumen.error, 'apart');
    assert.equal(asked.length, 1);
    assert.equal(existsSync(join(folder, 'data')), false);
    await lumen.close();

    // From the menu it is asked again, and "Copy" brings the data.
    answer.button = 1;
    assert.equal(await takeover.offer(true), true);
    await lumen.open();
    assert.equal(lumen.state, 'open');
    assert.equal(
      valueIn(join(folder, 'data'), 'SELECT count(*) FROM records'),
      3
    );
  }
);

test(
  'with only a key here that page comes at every start',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const first = aTakeover(home);
    const data = join(first.folder, 'data');
    const add = (action: string) => {
      const db = new Database(join(data, 'lumen.db'));
      db.prepare("INSERT INTO audit_events VALUES ('user', ?)").run(action);
      db.close();
    };
    const db = aDatabase(data, { records: [] });
    db.exec('CREATE TABLE audit_events (actor TEXT, action TEXT)');
    db.close();
    add('POST /api/keys/:provider/slots');
    writeFileSync(join(data, 'key-slots.json'), 'made up');
    for (const isFirst of [true, false]) {
      const { takeover, folder, asked, answer } = aTakeover(home);
      const { lumen } = aHost(t, { takeover, folder });
      answer.button = 0;
      await lumen.open();
      assert.equal(asked.length, isFirst ? 1 : 0);
      assert.equal(lumen.error, 'apart');
      // No engine has started, so nobody can choose a model yet.
      assert.equal(existsSync(join(data, 'lumen.pid')), false);
      await soon();
      again();
      await becomes(lumen, 'open');
      const slots = readFileSync(join(data, 'key-slots.json'), 'utf8');
      assert.equal(slots, 'made up');
      await lumen.close();
      // The stand-in for the engine leaves this one behind.
      rmSync(join(data, 'lumen.pid'), { force: true });
    }
    add('PUT /api/settings');
    const { takeover, folder } = aTakeover(home);
    const { lumen } = aHost(t, { takeover, folder });
    await lumen.open();
    assert.equal(lumen.state, 'open');
  }
);

test(
  'from that page the menu leads back to it, or to the copy',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked, answer } = aTakeover(home);
    // A first start that was ended can leave an empty file.
    mkdirSync(join(folder, 'data'));
    writeFileSync(join(folder, 'data/lumen.db'), '');
    const { lumen } = aHost(t, { takeover, folder });
    let chosen = 0;
    const shown: Promise<void>[] = [];
    const bring = createBring({
      lumen,
      takeover,
      refused: async () => null,
      chosen: () => (chosen += 1),
      show: () => shown.push(lumen.open()),
    });
    answer.button = 0;
    // Nobody had opened Lumen, so a no opens nothing.
    await bring('menu');
    assert.equal(asked.length, 1);
    assert.equal(shown.length, 0);
    assert.equal(lumen.state, 'closed');
    await lumen.open();
    assert.equal(lumen.error, 'apart');

    await bring('menu');
    await Promise.all(shown);
    assert.equal(shown.length, 1);
    assert.equal(lumen.error, 'apart');
    // The page comes back without a second question.
    assert.equal(asked.length, 2);
    assert.equal(chosen, 0);

    answer.button = 1;
    await bring('menu');
    await Promise.all(shown);
    assert.equal(shown.length, 2);
    assert.equal(asked.length, 3);
    assert.equal(chosen, 1);
    assert.equal(lumen.state, 'open');
    assert.equal(
      valueIn(join(folder, 'data'), 'SELECT count(*) FROM records'),
      3
    );
  }
);

test(
  'Lumen that is opened during the check keeps its question',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked, answer } = aTakeover(home);
    const { lumen } = aHost(t, { takeover, folder });
    let say = (_button: number) => {};
    answer.button = new Promise<number>((resolve) => (say = resolve));
    const opened: Promise<void>[] = [];
    let shown = 0;
    const bring = createBring({
      lumen,
      takeover,
      async refused() {
        opened.push(lumen.open());
        assert.ok(await until(() => asked.length === 1));
        return null;
      },
      chosen: () => {},
      show: () => (shown += 1),
    });
    await bring('menu');
    assert.equal(lumen.state, 'starting');
    assert.equal(answer.signal?.aborted, false);
    say(0);
    await Promise.all(opened);
    assert.equal(asked.length, 1);
    assert.equal(shown, 0);
    // It was not closed: this is what it says after "Not now".
    assert.equal(lumen.error, 'apart');
  }
);

test('a folder of Lumen that nobody may read stops nothing', async (t) => {
  const { lumen } = aHost(t);
  let isAllowed = false;
  let shown = 0;
  const takeover = {
    get isExpected() {
      if (isAllowed) return true;
      throw Object.assign(new Error('made up'), { code: 'EACCES' });
    },
  } as unknown as Takeover;
  const bring = createBring({
    lumen,
    takeover,
    refused: async () => null,
    chosen: () => {},
    show: () => (shown += 1),
  });
  for (const from of ['click', 'start', 'menu'] as const) await bring(from);
  assert.equal(shown, 0);
  // The next click counts again.
  isAllowed = true;
  await bring('click');
  assert.equal(shown, 1);
});

test(
  'a click in Lumen leaves samples open while this app keeps no data',
  onAMac,
  async (t) => {
    for (const why of ['arguments', 'signature']) {
      const home = aHome(t);
      aLumen(home);
      const { takeover, folder, asked } = aTakeover(home);
      const { lumen, checks } = aHost(t, { takeover, folder });
      checks.why = why;
      noChoices(t);
      let chosen = 0;
      const shown: Promise<void>[] = [];
      const bring = createBring({
        lumen,
        takeover,
        refused: async () => checks.why,
        chosen: () => (chosen += 1),
        show: () => shown.push(lumen.open()),
      });
      const result = aNote(home);
      assert.equal(takeover.isExpected, true);
      await bring('click');
      await Promise.all(shown);
      assert.equal(lumen.error, 'refused');
      await soon();
      again();
      await becomes(lumen, 'open');
      const contents = contentsOf();

      await bring('click');
      await bring('click');
      assert.equal(lumen.state, 'open');
      assert.equal(contentsOf(), contents);
      assert.equal(contents.destroyed, false);
      assert.equal(shown.length, 1);
      assert.equal(chosen, 0);
      assert.equal(asked.length, 0);
      // The click counts at the next ordinary start.
      assert.equal(existsSync(result), false);
      assert.equal(takeover.isExpected, true);
      assert.deepEqual(choices.asked, []);
      await lumen.close();
    }
  }
);

test(
  'beginning anew after a lost database names no copy',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked } = aTakeover(home);
    mkdirSync(join(folder, 'data'));
    writeFileSync(join(folder, 'data/logs.db'), 'x');
    // Its first answer is "Begin anew". Nothing could be copied over the rest.
    const { lumen } = aHost(t, { takeover, folder });
    await lumen.open();
    assert.equal(asked.length, 1);
    assert.equal(lumen.state, 'open');
  }
);

test('a copy that Lumen can not open goes again', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder } = aTakeover(home);
  const engine = aProgram(t, 'process.exit(1)');
  const { lumen } = aHost(t, { takeover, folder, engine });
  await lumen.open();
  assert.equal(lumen.state, 'failed');
  assert.equal(lumen.error, 'copy-failed');
  assert.match(await shownText(), /your data in Lumen is as it was/);
  await lumen.close();
  assert.equal(existsSync(join(folder, 'data')), false);
});

test('the button on the page of a copy ends it', noWindows, async (t) => {
  let ended = 0;
  const takeover = {
    isPlaced: false,
    recover() {},
    opened: () => null,
    async prepare(signal: AbortSignal, copying: () => void) {
      copying();
      if (!signal.aborted)
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve)
        );
      ended += 1;
      return 'cancelled';
    },
  } as unknown as Takeover;
  const { lumen, folder } = aHost(t, { takeover });
  const opening = lumen.open();
  while (!lumen.view) await soon();
  assert.match(await shownText(), /Copying your data.*<button>Cancel</s);
  again();
  await opening;
  assert.equal(lumen.error, 'copy-cancelled');
  assert.match(await shownText(), /You cancelled.*<button>Try again</s);
  assert.equal(existsSync(folder), false);

  // Closing Lumen ends a copy too.
  again();
  await becomes(lumen, 'starting');
  await soon();
  await lumen.close();
  assert.equal(ended, 2);
});
