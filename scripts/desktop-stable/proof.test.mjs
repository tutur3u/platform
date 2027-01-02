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
import { copiedApp } from './app-copy.mjs';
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
  isOneLess,
  isOnly,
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

import { NEWER } from './shown.mjs';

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

test('a slow update stays on its way until the app breaks it off', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-slow-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const size = 1e6;
  writeFileSync(join(folder, 'Tuturuuu-macos-arm64.zip'), Buffer.alloc(size));
  const notes = [];
  const traces = [];
  let isSlow = true;
  const server = createServer(
    answerFrom(
      older,
      folder,
      (word) => notes.push(word),
      (line) => traces.push(line),
      () => isSlow
    )
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const load = (ms) =>
    new Promise((resolve, reject) => {
      const { port } = server.address();
      const from = { port, host: '127.0.0.1', path: zip };
      request({ ...from, headers: { host: HOST } }, (answer) => {
        let bytes = 0;
        answer.on('data', (chunk) => {
          bytes += chunk.length;
        });
        answer.on('error', () => {});
        const end = () => setTimeout(() => resolve(bytes), 50);
        answer.on('close', end);
        if (ms) setTimeout(() => answer.destroy(), ms);
      })
        .on('error', reject)
        .end();
    });
  const some = await load(1500);
  assert.ok(some > size / 3 && some < size, String(some));
  assert.deepEqual(notes, []);
  assert.match(traces.at(-1), /^GET \S+\.zip breaks off after \d+ bytes$/u);
  isSlow = false;
  assert.equal(await load(), size);
  assert.deepEqual(notes, ['Tuturuuu-macos-arm64.zip']);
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
  // The engine of 1.1.2 is started in another way, and only that way counts.
  const { runs } = NEWER;
  assert.match(fault({}, { runs }), /another program/u);
  const verified = list.map((one) => ({
    ...one,
    args: one.args.replace(' start --port 5000', runs),
  }));
  const now = { ...how, runs };
  assert.equal(engineFault(right, verified, now), null);
  assert.match(engineFault(right, verified, how), /another program/u);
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

test('a removed key is gone, and only that one', () => {
  assert.ok(isOneLess(['a 1', 'b 2'], ['a 1']));
  assert.ok(isOneLess(['a 1'], []));
  for (const now of [['a 1', 'b 2'], [], ['a 3'], ['a 1', 'b 2', 'c 3']])
    assert.ok(!isOneLess(['a 1', 'b 2'], now));
  assert.ok(isOnly(['a 1'], ['a 1']));
  assert.ok(isOnly([], []));
  for (const now of [[], ['a 2'], ['a 1', 'b 2']])
    assert.ok(!isOnly(['a 1'], now));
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
