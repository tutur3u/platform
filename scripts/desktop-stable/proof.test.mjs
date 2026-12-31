import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appTest } from './app-fixture.mjs';
import { fixedApp } from './fixed-app.mjs';
import { rowWords } from '../desktop-canary/signed-use/steps.mjs';
import { createUnopened, remainsUnopened } from './empty-project.mjs';
import { LISTS } from './contract.mjs';
import { answerFrom, fileFor, isHere, nameAnswer } from './feed.mjs';
import {
  copyScript,
  countIn,
  engineFault,
  hasEvery,
  hintsOf,
  isInstallingIn,
  isOnlyHere,
  isProgram,
  keysIn,
  listenersIn,
  markOfBrowser,
  processesIn,
  reachDownload,
  recordIn,
  finishRecovery,
  offerState,
  tokenIn,
  undo,
} from './proof.mjs';

const HOST = 'tuturuuu.com';
const older = { version: '1.1.1', list: LISTS.older };
const zip = '/desktop/download/1.1.1/Tuturuuu-macos-arm64.zip';
const latest = '/desktop/download/latest/releases.json';
const native = '/desktop/download/native/releases.json';

test('the local website has one list and one zip and nothing else', () => {
  const file = (address, method = 'GET', name = HOST) =>
    fileFor(older, method, name, address);
  assert.equal(file(latest), 'releases.json');
  assert.equal(file(`${latest}?version=1.0.0`), 'releases.json');
  assert.equal(file(zip, 'HEAD'), 'Tuturuuu-macos-arm64.zip');
  for (const refused of [
    file('/'),
    file(native),
    file(zip.replace('1.1.1', '1.0.0')),
    file('/desktop/download/1.1.1/../../../etc/hosts'),
    file(latest, 'POST'),
    file(latest, 'GET', 'example.com'),
  ])
    assert.equal(refused, null);
  // The release has a list of its own and does not get the older one.
  const next = { version: '1.1.99', list: LISTS.release };
  assert.equal(fileFor(next, 'GET', HOST, native), 'releases.json');
  assert.equal(fileFor(next, 'GET', HOST, latest), null);
});

test('only a whole answer to the app counts as an update', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-feed-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, 'releases.json'), '{}');
  writeFileSync(join(folder, 'Tuturuuu-macos-arm64.zip'), Buffer.alloc(8e7));
  const notes = [];
  const traces = [];
  const server = createServer(
    answerFrom(
      older,
      folder,
      (word) => notes.push(word),
      (line) => traces.push(line)
    )
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const get = (path, { method = 'GET', isCut = false } = {}) =>
    new Promise((resolve, reject) => {
      const { port } = server.address();
      const headers = { host: HOST };
      request({ port, host: '127.0.0.1', path, method, headers }, (answer) => {
        if (isCut) {
          answer.destroy();
          return setTimeout(resolve, 200);
        }
        answer.resume().on('end', () => setTimeout(resolve, 50));
      })
        .on('error', reject)
        .end();
    });
  await get(latest, { method: 'HEAD' });
  await get(zip, { method: 'HEAD' });
  await get(zip, { isCut: true });
  assert.deepEqual(notes, []);
  assert.match(traces.at(-1), /^GET \S+\.zip breaks off after \d+ bytes$/u);
  await get(`${latest}?probe`);
  assert.deepEqual(notes.splice(0), ['probe']);
  await get(native);
  await get('/');
  assert.deepEqual(notes.splice(0), ['other-list', 'other']);
  await get(latest);
  await get(zip);
  assert.deepEqual(notes, ['releases.json', 'Tuturuuu-macos-arm64.zip']);
  assert.equal(
    traces.at(-1),
    'GET Tuturuuu-macos-arm64.zip ends after 80000000 bytes'
  );
  assert.equal(countIn(`${notes.join('\n')}\nprobe\n`, 'releases.json'), 1);
});

test('nobody but this Mac is answered', () => {
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1'])
    assert.ok(isHere(address));
  for (const address of ['192.168.0.7', '::ffff:10.0.0.2', '', undefined])
    assert.ok(!isHere(address));
  const said = 'p42\nf20\nn127.0.0.1:443\nf21\nn[::1]:443\n';
  assert.ok(isOnlyHere(listenersIn(said)));
  for (const other of [
    '',
    'p42\nn*:443\n',
    'p42\nn127.0.0.1:443\n',
    `${said}p43\nn*:443\n`,
    `${said}n192.168.0.7:443\n`,
  ])
    assert.ok(!isOnlyHere(listenersIn(other)), other);
});

test('the name of the website leads to this Mac, without an HTTPS record', () => {
  const ask = (name, type) =>
    Buffer.concat([
      Buffer.from([7, 9, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
      ...name
        .split('.')
        .map((label) => Buffer.from([label.length, ...Buffer.from(label)])),
      Buffer.from([0, 0, type, 0, 1]),
    ]);
  for (const name of [HOST, `ready-3.${HOST}`, HOST.toUpperCase()]) {
    const plain = nameAnswer(ask(name, 1));
    assert.deepEqual([...plain.subarray(0, 2)], [7, 9]);
    assert.equal(plain.readUInt16BE(6), 1);
    assert.deepEqual([...plain.subarray(-4)], [127, 0, 0, 1]);
    assert.equal(nameAnswer(ask(name, 28)).at(-1), 1);
    // 65 is the record that also names the public addresses.
    const none = nameAnswer(ask(name, 65));
    assert.equal(none.readUInt16BE(6), 0);
    assert.equal(none.length, ask(name, 65).length);
  }
  for (const name of [`api.${HOST}`, `x${HOST}`, 'example.com'])
    assert.equal(nameAnswer(ask(name, 1)), null);
});

test('the public addresses are read from both forms of the HTTPS record', () => {
  const hex =
    '0001000001000602683302683200040008681A02E2AC43469D000600102606470000200000 00000000681A02E2';
  assert.deepEqual(hintsOf(`\\# 45 ${hex}\n`), [
    '104.26.2.226',
    '172.67.70.157',
    '2606:4700:0020:0000:0000:0000:681a:02e2',
  ]);
  assert.deepEqual(
    hintsOf('1 . alpn="h3,h2" ipv4hint=104.26.2.226,172.67.70.157'),
    ['104.26.2.226', '172.67.70.157']
  );
  assert.deepEqual(hintsOf(''), []);
});

test('only an answer of macOS says that there is no HTTPS record', () => {
  const line = (data) =>
    `Timestamp     A/R  Flags IF Name Type Class Rdata\n16:13:20.123  Add  2 0 ${HOST}. HTTPS IN ${data}\n`;
  assert.equal(recordIn(line('0.0.0.0    No Such Record')), 'none');
  assert.equal(recordIn(line('1 . alpn="h3,h2"')), 'there');
  assert.equal(recordIn('DATE: ---Tue 29 Dec 2026---\n'), 'no answer');
  assert.equal(tokenIn('pf enabled\nToken : 1234567890\n'), '1234567890');
  assert.equal(tokenIn('pfctl: Permission denied\n'), null);
});

test('each begun step is taken back, whatever happens to the others', async () => {
  const done = [];
  const actions = {
    server: () => done.push('server'),
    async hosts() {
      throw new Error('no');
    },
    certificate: () => done.push('certificate'),
    names: () => done.push('names'),
  };
  assert.deepEqual(await undo(['names', 'hosts', 'server'], actions), [
    'hosts',
  ]);
  assert.deepEqual(done, ['server', 'names']);
  assert.deepEqual(await undo([], actions), []);
});

const app = '/Applications/Tuturuuu.app/Contents/MacOS/Tuturuuu';
const program = '/Applications/Tuturuuu.app/Contents/Resources/lumen/lumen';
const list = processesIn(`  100     1 Tue Dec 29 13:00:10 2026     ${app}
  101   100 Tue Dec 29 13:00:12 2026     ${program} desktop-guardian 5000 keychain /log
  102   101 Tue Dec 29 13:00:13 2026     ${program} start --port 5000
  200     1 Tue Dec 29 12:00:00 2026     ${program} start --port 5001
  300     1 Tue Dec 29 13:00:14 2026     /usr/bin/other start --port 5002
`);

test('the engine belongs to this very start of the app', () => {
  assert.equal(list.length, 5);
  assert.ok(isProgram(`${app} --one`, app) && !isProgram(`${app}Two`, app));
  const right = {
    pid: 102,
    port: 5000,
    open: false,
    startedAt: '2026-12-29T13:00:13.000Z',
  };
  const how = {
    program,
    app: 100,
    since: Date.UTC(2026, 11, 29, 13, 0, 10, 900),
  };
  const fault = (note, change = {}) =>
    engineFault({ ...right, ...note }, list, { ...how, ...change });
  assert.equal(fault({}), null);
  assert.equal(fault({ startedAt: undefined }), null);
  assert.equal(engineFault(null, list, how), fault({ pid: 9 }));
  assert.match(fault({ pid: 101, startedAt: undefined }), /another program/u);
  assert.match(fault({ pid: 300 }), /another program/u);
  assert.match(fault({ pid: 200 }), /older than this start/u);
  assert.match(
    fault({ pid: 200, startedAt: undefined }, { since: 0 }),
    /Another app/u
  );
  assert.match(fault({}, { app: 7 }), /Another app/u);
  assert.match(fault({ startedAt: '2026-12-29T13:00:20Z' }), /another time/u);
  assert.match(fault({ startedAt: 'soon' }), /another time/u);
  for (const note of [
    { open: true },
    { port: 80 },
    { port: '5000' },
    { port: 5000.2 },
    { port: undefined },
  ])
    assert.match(fault(note), /not ready/u);
});

test('the first saved key has to be there, not just any key', () => {
  const item = (service, account, made) => `keychain: "/made-up.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>="${account}"
    "cdat"<timedate>=0x32303236  "${made}\\000"
    "svce"<blob>="${service}"
`;
  const service = 'com.tutur3u.lumen';
  const first = item(service, 'openai/1', '20261229130000Z');
  const before = keysIn(`${item('other', 'a', '1')}${first}`, service);
  assert.equal(before.length, 1);
  const next = item(service, 'openai/2', '20261229130500Z');
  assert.ok(hasEvery(before, keysIn(first + next, service)));
  assert.ok(!hasEvery(before, keysIn(next, service)));
  const again = item(service, 'openai/1', '20261229130500Z');
  assert.ok(!hasEvery(before, keysIn(again, service)));
  assert.ok(!hasEvery([], keysIn(first, service)));
  assert.throws(
    () => keysIn(first.replace('"cdat"', '"mdat"'), service),
    /could not be read/u
  );
});

test('the app comes from a downloaded disk image and replaces the older one', () => {
  assert.equal(
    markOfBrowser(Date.UTC(2026, 11, 29, 13), 'ab-1'),
    `0083;${(Date.UTC(2026, 11, 29, 13) / 1000).toString(16)};Safari;AB-1`
  );
  assert.equal(
    copyScript('/Volumes/Tuturuuu/Tuturuuu.app'),
    'tell application "Finder" to duplicate (POSIX file "/Volumes/Tuturuuu/Tuturuuu.app" as alias) to (POSIX file "/Applications" as alias) with replacing'
  );
  assert.throws(() => copyScript('/Volumes/a" as alias) & "/b.app'));
});

test('the installer is done once its line has no process', () => {
  const id = 'com.tuturuuu.desktop';
  assert.ok(isInstallingIn(`12\t0\t${id}.ShipIt\n`, id));
  assert.ok(!isInstallingIn(`-\t0\t${id}.ShipIt\n`, id));
  assert.ok(!isInstallingIn(`12\t0\t${id}.nightly.ShipIt\n`, id));
});

test('an unreadable menu is never proof of absence', () => {
  for (const answer of [null, undefined, '', 'plain', 'marked'])
    assert.equal(offerState(answer), null);
  assert.equal(offerState('absent'), false);
  assert.equal(offerState('offered'), true);
});

test('rollback waits for the detached recovery even when the network came back early', async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    ref() {},
  });
  const order = ['online'];
  const rollback = finishRecovery(child).then((ok) => {
    if (ok) order.push('rollback');
  });
  await Promise.resolve();
  assert.deepEqual(order, ['online']);
  order.push('timer');
  child.exitCode = 0;
  child.emit('exit', 0, null);
  await rollback;
  assert.deepEqual(order, ['online', 'timer', 'rollback']);
  assert.equal(
    await finishRecovery({ exitCode: null, signalCode: 'SIGTERM' }),
    false
  );
});

test('the network may come back only after the last look without it', () => {
  const use = readFileSync(join(import.meta.dirname, 'use.mjs'), 'utf8');
  const order = [
    "step('network still off', assertOff)",
    "assertStopped('The app did not quit offline')",
    'letNetworkBack();',
    'await finishRecovery(recovery)',
    'await networkReturned()',
  ].map((words) => use.indexOf(words));
  assert.ok(order.every((at, index) => at > (order[index - 1] ?? 0)));
  assert.equal(use.split('letNetworkBack();').length, 2);
  // After the word is given, nothing can count as offline any more.
  const mac = readFileSync(
    join(import.meta.dirname, '../desktop-canary/signed-use/mac.mjs'),
    'utf8'
  );
  assert.match(
    mac,
    /function letNetworkBack\(\) \{\n {2}offSince = Number\.NaN;\n {2}writeFileSync\(PATHS\.over, ''\);/u
  );
});

import { settingsFirst } from './settings.mjs';

test('model settings come first and every page must load without an error', async () => {
  const visit = async (
    fault,
    ready = true,
    cold = true,
    modelRows = ['OpenAI'],
    afterReady = modelRows
  ) => {
    const seen = [];
    let running = false;
    let reads = 0;
    const started = {
      hands: (...args) => {
        seen.push(args.at(-1));
        return true;
      },
      shows: () => true,
      hasOnly: (content, gone) => {
        assert.match('This page stopped working', new RegExp(gone));
        if (seen.at(-1) === '^AI models and keys$' && !fault) {
          assert.ok(running);
          if (reads++ > 0) modelRows = afterReady;
          return (
            modelRows.some((row) => new RegExp(content).test(row)) &&
            !modelRows.some((row) => new RegExp(gone).test(row))
          );
        }
        assert.notEqual(content, seen.at(-1));
        return seen.at(-1) !== fault;
      },
    };
    await settingsFirst(
      started,
      'App',
      assert.ok,
      assert.ok,
      async (seconds) => {
        assert.equal(seconds, 120);
        assert.deepEqual(seen, ['Settings…', '^AI models and keys$']);
        running = ready;
        return ready;
      },
      () => cold
    );
    return seen;
  };
  for (const rows of [
    ['Keys'],
    [
      'Keys',
      'The list of your keys can’t be read, so no key is used and none can be changed.',
    ],
    ['OpenAI', 'The list of your keys can’t be read'],
    ['OpenAI', 'Tuturuuu couldn’t open the local data.'],
    ['OpenAI', 'This page stopped working'],
  ])
    await assert.rejects(visit(null, true, true, rows), /stopped working/);
  await assert.rejects(
    visit(
      null,
      true,
      true,
      ['OpenAI'],
      ['OpenAI', 'This page stopped working']
    ),
    /stopped after startup/
  );
  const path = await visit();
  assert.equal(path.at(-1), '^Close$');
  const pages = path.slice(1, -1);
  assert.equal(new Set(pages).size, 8);
  for (const page of pages)
    await assert.rejects(visit(page), /stopped working/);
  await assert.rejects(visit(null, true, false), /already running/);
  await assert.rejects(visit(null, false), /expected engine/);
});

appTest('the trial finds every English Settings control and row', async () => {
  const app = (path) =>
    readFileSync(join(fixedApp(), 'apps/desktop/app', path), 'utf8');
  const ui = (file) => app('pages/src/ui/' + file);
  const names = [
    ui('app/texts/frame.ts'),
    ui('app/texts/lumen-rows.ts'),
    ui('i18n/en-settings.ts'),
    ui('i18n/en.ts'),
  ].join('\n');
  const rows = [
    names,
    ui('app/settings/activity-settings.tsx'),
    ui('app/settings/engine-page.tsx'),
    ui('app/texts/models.ts'),
    app('pages/src/secrets/store.ts'),
  ].join('\n');
  const labels = [...names.matchAll(/: '([^'\n]+)'/gu)].map(
    ([, value]) => value
  );
  const find = (pattern) =>
    labels.some((label) => new RegExp(pattern).test(label));
  const controls = [];
  await settingsFirst(
    {
      shows: find,
      hands(verb, name, item) {
        if (verb === 'menu')
          return (
            item === 'Settings…' &&
            app('src/main/strings.ts').includes("settings: 'Settings'")
          );
        controls.push(name);
        return find(name);
      },
      hasOnly(content, gone) {
        for (const error of gone.split('|'))
          assert.ok(rows.includes(error), error);
        assert.ok(rows.includes(content.replace(/^\^|\$$/gu, '')), content);
        return true;
      },
    },
    'Tuturuuu',
    assert.ok,
    assert.ok,
    async () => true,
    () => true
  );
  assert.equal(controls.at(-1), '^Close$');
  assert.ok(
    ui('app/settings/index.tsx').includes("aria-label={t('app.close')}")
  );
  assert.ok(names.includes("'app.close': 'Close'"));
});

appTest('the trial matches menu, planner, forms and upgrade text', () => {
  const read = (path) => readFileSync(join(import.meta.dirname, path), 'utf8');
  const trial = [
    'use.mjs',
    'made-up.mjs',
    '../desktop-canary/signed-use/mac.mjs',
  ]
    .map(read)
    .join('\n');
  for (const [file, labels] of Object.entries({
    'src/main/strings.ts': [
      'Go',
      'Lumen',
      'Apps',
      'Tasks',
      'Before you use this new version',
      'Quit',
      'Go on',
      'Settings…',
      'Open this link in your browser?',
      'Cancel',
    ],
    'src/main/this-mac/message-text.ts': [
      'Start on this Mac',
      'File',
      'Remind me to export',
      'Go back to a copy…',
      'Use the copy last changed',
    ],
    'src/page/text.ts': ['Nothing planned today', 'New list', 'Add a task'],
    'src/main/lock/text.ts': ['Not Now'],
    'src/shared/updates-text.ts': ['Updates', 'Install now'],
    'pages/src/ui/app/texts/forms.ts': [
      'Forms',
      'Form title',
      'New form',
      'Saved on this Mac',
    ],
    'pages/src/ui/app/texts/lumen-rows.ts': ['Projects'],
    'pages/src/ui/app/texts/chat.ts': [
      'Ask a question',
      'Chat needs an AI model on this Mac',
      'Look again',
      'Memory',
      'Open its download page',
      'Send',
      'Show how',
      'Still no model found',
    ],
    'pages/src/ui/app/texts/models.ts': ['In use'],
    'pages/src/ui/routes/forms/side-texts.ts': ['No forms yet'],
    'pages/src/ui/i18n/en.ts': ['Close'],
  })) {
    const text = readFileSync(
      join(fixedApp(), 'apps/desktop/app', file),
      'utf8'
    );
    for (const label of labels) {
      assert.ok(trial.includes(label), label);
      assert.ok(
        text.includes(
          "'" +
            label.replace(/…$/u, '') +
            (['Nothing planned today', 'Still no model found'].includes(label)
              ? '.'
              : '') +
            "'"
        ),
        file + ' ' + label
      );
    }
  }
  // Go > Lumen is the private chat. Go > Chat would open the team chat.
  assert.match(read('made-up.mjs'), /LUMEN_ITEM = \['Go', 'Lumen'\]/u);
  assert.doesNotMatch(trial, /'Go', 'Chat'/u);
  assert.match(
    readFileSync(join(fixedApp(), 'apps/desktop/app/src/main/menu.ts'), 'utf8'),
    /label: text\.lumen,\s+enabled,\s+click: \(\) => actions\.open\('lumen'\)/u
  );
  assert.ok(
    readFileSync(
      join(fixedApp(), 'apps/desktop/app/src/main/this-mac/messages.ts'),
      'utf8'
    ).includes("'Newest copy for 1.0'")
  );
  // The app opens a tile only after a click that it saw itself.
  assert.match(read('made-up.mjs'), /await started\.openApp\('Forms'\);/u);
  for (const source of [
    'made-up.mjs',
    '../desktop-canary/signed-use/mac.mjs',
  ]) {
    assert.ok(read(source).includes("hands('press', '^Close$')"));
  }
});

test('a form in the list is found by its name with the time behind it', () => {
  const row = new RegExp(rowWords('Survey one'), 'u');
  assert.match('Survey one Changed at 10:41 PM', row);
  assert.match('Survey one', row);
  assert.doesNotMatch('No forms yet', row);
  const read = (name) => readFileSync(join(import.meta.dirname, name), 'utf8');
  assert.match(read('made-up.mjs'), /FORM_ROW = rowWords\(FORM\);/u);
  // Gone counts only in a list that has come and is empty.
  const use = read('use.mjs');
  assert.match(use, /shows\(FORM_ROW\), 'The form is lost'/u);
  assert.match(
    use,
    /shows\(NO_FORMS, 30\)[^;]+;\s+need\(started\.hasOnly\(NO_FORMS, FORM_ROW\)/u
  );
});

test('the menu records unexpected focus and still needs the link', () => {
  const link = 'Open its download page';
  const look = 'Look again';
  for (const [opening, keys, expected] of [
    [look, [link], true],
    [look, [look], false],
    [link, [], true],
    ['AXDialog', [link], true],
    ['other', [look, link], true],
    ['Show how', ['Ask a question'], false],
    ['unknown', [look, null], false],
    [null, [], false],
  ]) {
    const events = [];
    const tab = () => {
      events.push('Tab');
      return keys.shift();
    };
    const record = (name) => events.push(name);
    const tabs = keys.map(() => 'Tab');
    assert.equal(reachDownload(opening, tab, record), expected);
    if (opening && opening !== look) tabs.unshift(opening);
    assert.deepEqual(events, tabs);
  }
});

test('the question in 1.1.1 is sent with keys alone', () => {
  const read = (name) => readFileSync(join(import.meta.dirname, name), 'utf8');
  const source = read('made-up.mjs');
  const keys = source.slice(
    source.indexOf('function sendWithKeys('),
    source.indexOf('function askWithoutModel(')
  );
  assert.match(keys, /'key', TAB\)[^]*'\^Send\$'[^]*'key', RETURN\)/u);
  assert.doesNotMatch(keys, /'press'|'click'/u);
  // The link and "Look again" too. The box itself is one of macOS.
  const without = source.slice(
    source.indexOf('function askWithoutModel('),
    source.indexOf('async function askWithKeys(')
  );
  assert.match(
    without,
    /'\^Show how\$'[^]*'\^Look again\$'[^]*key\(TAB\)[^]*'\^Open its download page\$'[^]*key\(RETURN\)[^]*'\^Cancel\$'[^]*'\^Open its download page\$'[^]*key\(TAB\)[^]*'\^Look again\$'[^]*key\(RETURN\)/u
  );
  assert.deepEqual(
    [...without.matchAll(/'(?:press|click)', '([^']+)'/gu)].map(([, it]) => it),
    ['^Show how$', '^Cancel$']
  );
  assert.ok(without.includes("picture('model-menu-focus')"));
  assert.match(source, /await until\(30, .*shows\(.*escaped\(ANSWER\).* 0\)/u);
  // Without a model first, and before any key is saved.
  const fill = source.slice(source.indexOf('export async function fill('));
  const at = (words) => {
    assert.ok(fill.includes(words), words);
    return fill.indexOf(words);
  };
  assert.ok(
    at('askWithoutModel(started)') < at('answersOnPage(session, send)')
  );
  assert.ok(
    at('answersOnPage(session, send)') < fill.indexOf('await saveIt()')
  );
  assert.match(
    source,
    /const send = \(\) => askWithKeys\(started\);\s+need\(await answersOnPage\(session, send\)/u
  );
});

test('an unopened project stays listed without getting a replacement database', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'stable-empty-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const id = '11111111-1111-4111-8111-111111111111';
  const workspaceId = '22222222-2222-4222-8222-222222222222';
  const folder = join(home, 'projects', id);
  mkdirSync(folder, { recursive: true });
  const created = await createUnopened(home, async (method, path, body) => {
    assert.deepEqual(
      [method, path, body],
      ['POST', 'workspaces', { name: 'Garden', project: 'Seedlings' }]
    );
    return { status: 200, value: { id, workspaceId, name: body.project } };
  });
  assert.deepEqual(created, { id, workspaceId });
  const group = {
    id: workspaceId,
    name: 'Garden',
    projects: [{ id, name: 'Seedlings' }],
  };
  const check = (status, error, workspaces = [group], write = false) =>
    remainsUnopened(
      home,
      async (...args) => {
        if (args[1] === 'workspaces')
          return { status: 200, value: { workspaces } };
        assert.deepEqual(args, ['GET', 'collections', undefined, 30000, id]);
        if (write) writeFileSync(join(folder, 'new.db'), '');
        return { status, value: { error } };
      },
      created
    );
  const absent = 'project_database_unavailable';
  assert.equal(await check(409, absent), true);
  assert.equal(await check(409, absent, []), false);
  assert.equal(await check(409, absent, [{ ...group, projects: [] }]), false);
  assert.equal(await check(200, absent), false);
  assert.equal(await check(409, 'other'), false);
  assert.equal(await check(409, absent, [group], true), false);
});
