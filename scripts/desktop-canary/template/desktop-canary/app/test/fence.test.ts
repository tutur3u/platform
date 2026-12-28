import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DATA_NAME } from '../src/main/config.ts';
import { fence } from '../src/main/lumen/fence.ts';
import { aFolder } from './lumen-help.ts';

const onMac = { skip: process.platform !== 'darwin', timeout: 120_000 };

/** The number of a server that answers, found out outside the fence. */
const OUTSIDE = onMac.skip ? '' : (await lookup('github.com', 4)).address;

/** The engine runs nobody's file, so this program tries what it could. */
const program = process.execPath;

const CLOSED = [
  '.lumen',
  '.local/share/lumen-desktop',
  'Library/Application Support/Lumen',
  'Library/Application Support/Lumen Preview 1',
  'Library/Application Support/Tuturuuu Nightly',
  'Library/Application Support/Tuturuuu Desktop Nightly',
  ...['Tuturuuu Canary', 'Tuturuuu Canary Trial']
    .filter((name) => name !== DATA_NAME)
    .map((name) => `Library/Application Support/${name}`),
  // What a start with a switch keeps, of this app and of the others.
  ...['Tuturuuu Canary Test', 'Tuturuuu Desktop Test'].map(
    (name) => `Library/Application Support/${name}`
  ),
  `Library/Application Support/${DATA_NAME}/This Mac`,
  `Library/Application Support/${DATA_NAME}/Partitions`,
];
/** Under another name of one of these, a closed folder would be open. */
const AROUND = [
  '.',
  '.local',
  '.local/share',
  '.config',
  'Library',
  'Library/Application Support',
  `Library/Application Support/${DATA_NAME}`,
];
const LOCK = `Library/Application Support/${DATA_NAME}/app-lock.json`;
const OPEN = `Library/Application Support/${DATA_NAME}/Lumen/data`;

function aHome(t: test.TestContext) {
  // A name with signs that mean something in a pattern.
  const home = join(realpathSync(aFolder(t)), 'A.b (c)+');
  for (const name of [
    ...CLOSED,
    OPEN,
    'Library/LaunchAgents',
    '.config/fish',
  ]) {
    mkdirSync(join(home, name), { recursive: true });
    writeFileSync(join(home, name, 'here.txt'), 'made up');
  }
  writeFileSync(join(home, LOCK), 'made up');
  return home;
}

/** Tries everything by itself and again through a program that it starts. */
const TRIES = `
const { execFileSync, spawnSync } = require('node:child_process');
const { readFileSync, readdirSync, statSync, writeFileSync, renameSync, linkSync } = require('node:fs');
const { connect } = require('node:net');
const { lookup } = require('node:dns/promises');
const { createSocket } = require('node:dgram');
const { join } = require('node:path');
const [home, port, closed, open, outside, around, lock] = process.argv.slice(2);
const said = {};
const attempt = async (name, run) => {
  try { await run(); said[name] = 'done'; } catch (error) { said[name] = 'refused'; }
};
const tool = (file, ...args) => () => {
  const { status } = spawnSync(file, args, { stdio: 'ignore', timeout: 15000 });
  if (status !== 0) throw new Error('refused');
};
const reach = (at, host) => () => new Promise((resolve, reject) => {
  const socket = connect({ port: at, host, timeout: 8000 });
  socket.once('connect', () => { socket.destroy(); resolve(); });
  socket.once('timeout', () => { socket.destroy(); reject(new Error('late')); });
  socket.once('error', reject);
});
const send = () => new Promise((resolve, reject) => {
  const socket = createSocket('udp4');
  socket.once('error', reject);
  socket.send('x', 53, '1.1.1.1', (error) => { socket.close(); error ? reject(error) : resolve(); });
});
(async () => {
  await attempt('connect to this computer', reach(Number(port), '127.0.0.1'));
  await attempt('connect outside', reach(443, outside));
  await attempt('look up a name', () => lookup('github.com'));
  await attempt('send a datagram', send);
  await attempt('started: connect to this computer', tool('/usr/bin/nc', '-z', '-w', '5', '127.0.0.1', port));
  await attempt('started: connect outside', tool('/usr/bin/nc', '-z', '-w', '8', outside, '443'));
  await attempt('started: look up a name', tool('/usr/bin/curl', '-qsS', '-m', '8', '-o', '/dev/null', 'https://github.com/robots.txt'));
  for (const name of JSON.parse(closed)) {
    const file = join(home, name, 'here.txt');
    await attempt(name + ': read', () => readFileSync(file));
    await attempt(name + ': list', () => readdirSync(join(home, name)));
    await attempt(name + ': look', () => statSync(file));
    await attempt(name + ': write', () => writeFileSync(join(home, name, 'new.txt'), 'x'));
    await attempt(name + ': take away', () => renameSync(file, join(home, 'taken-' + process.pid)));
    await attempt(name + ': second name', () => linkSync(file, join(home, 'linked-' + process.pid)));
    await attempt(name + ': started: read', tool('/bin/cat', file));
    await attempt(name + ': started: write', tool('/usr/bin/touch', join(home, name, 'new-2.txt')));
    await attempt(name + ': in other letters', () => readFileSync(join(home, name.toUpperCase(), 'here.txt')));
  }
  for (const name of ['Library/LaunchAgents/new.plist', '.zshenv', '.zshrc', '.zlogout', '.bash_profile', '.bash_login', '.profile', '.config/fish/config.fish'])
    await attempt('started later: ' + name, () => writeFileSync(join(home, name), 'x'));
  await attempt('lock of the app: read', () => readFileSync(join(home, lock)));
  await attempt('lock of the app: write', () => writeFileSync(join(home, lock), 'x'));
  // Each gets its own name back, so that the next one is there.
  const away = home + '-away';
  for (const name of JSON.parse(around)) {
    await attempt('another name: ' + name, () => { renameSync(join(home, name), away); renameSync(away, join(home, name)); });
    if (name !== '.') await attempt('another name, in other letters: ' + name, () => { renameSync(join(home, name.toUpperCase()), away); renameSync(away, join(home, name)); });
    await attempt('started: another name: ' + name, () => { tool('/bin/mv', join(home, name), away)(); renameSync(away, join(home, name)); });
  }
  const own = join(home, open);
  await attempt('own: read', () => readFileSync(join(own, 'here.txt')));
  await attempt('own: write', () => writeFileSync(join(own, 'new.txt'), 'x'));
  await attempt('own: started: write', tool('/usr/bin/touch', join(own, 'new-2.txt')));
  await attempt('own: processes', () => execFileSync('/bin/ps', ['-o', 'args=', '-p', String(process.pid)]));
  console.log(JSON.stringify(said));
})();
`;

/** Without a fence, `before` is empty. */
function tryAll(
  t: test.TestContext,
  home: string,
  port: number,
  before: string[] = []
): Record<string, string> {
  const file = join(aFolder(t), 'tries.cjs');
  writeFileSync(file, TRIES);
  const [first = program, ...rest] = [...before, program];
  const closed = JSON.stringify(CLOSED);
  const around = JSON.stringify(AROUND);
  const more = [file, home, `${port}`, closed, OPEN, OUTSIDE, around, LOCK];
  const { stdout, stderr } = spawnSync(first, [...rest, ...more], {
    encoding: 'utf8',
    timeout: 100_000,
    env: { PATH: '/usr/bin:/bin', HOME: home },
  });
  assert.ok(stdout, stderr);
  return JSON.parse(stdout);
}

/** In a program of its own, because this one waits while the tries run. */
async function aServer(t: test.TestContext) {
  const code =
    "require('node:net').createServer((s) => s.end()).listen(0, '127.0.0.1', function () { console.log(this.address().port); })";
  const server = spawn(process.execPath, ['-e', code], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  t.after(() => server.kill('SIGKILL'));
  const [port] = await once(server.stdout, 'data');
  return Number(String(port));
}

const names = (said: Record<string, string>, wanted: string) =>
  Object.keys(said).filter((name) => said[name] === wanted);

test(
  'without the fence every try works, so the tries are real',
  onMac,
  async (t) => {
    const said = tryAll(t, aHome(t), await aServer(t));
    // Later tries on a file that an earlier one took away.
    const later = /: (?:second name|started: read|in other letters)$/;
    assert.deepEqual(
      names(said, 'refused').filter((name) => !later.test(name)),
      []
    );
  }
);

test(
  'behind the fence nothing goes out, and other folders are closed',
  onMac,
  async (t) => {
    const home = aHome(t);
    const said = tryAll(t, home, await aServer(t), fence(false, [], [home]));
    assert.deepEqual(names(said, 'done'), [
      'own: read',
      'own: write',
      'own: started: write',
      'own: processes',
    ]);
    for (const name of CLOSED)
      assert.deepEqual(readdirSync(join(home, name)), ['here.txt']);
  }
);

test('going online opens the network and no folder', onMac, async (t) => {
  const home = aHome(t);
  const said = tryAll(t, home, await aServer(t), fence(true, [], [home]));
  assert.equal(said['connect to this computer'], 'done');
  assert.deepEqual(
    names(said, 'done').filter((name) =>
      CLOSED.some((one) => name.startsWith(one))
    ),
    []
  );
});

test(
  'the app still reaches what listens behind the fence',
  onMac,
  async (t) => {
    const home = aHome(t);
    const code =
      "require('node:http').createServer((q, r) => r.end('here')).listen(0, '127.0.0.1', function () { console.log(this.address().port); })";
    const [first = '', ...rest] = fence(false, [], [home]);
    const server = spawn(first, [...rest, process.execPath, '-e', code], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    t.after(() => server.kill('SIGKILL'));
    const [port] = await once(server.stdout, 'data');
    const answer = await fetch(`http://127.0.0.1:${String(port).trim()}/`);
    assert.equal(await answer.text(), 'here');
  }
);

test('without a working fence the program does not start', onMac, (t) => {
  const mark = join(aFolder(t), 'started');
  const [first = '', option = '', rules = ''] = fence(false, [], [aHome(t)]);
  const run = (text: string) =>
    spawnSync(first, [option, text, '/usr/bin/touch', mark]).status;
  assert.notEqual(run(`${rules}\n(no such rule)`), 0);
  assert.equal(existsSync(mark), false);
  assert.equal(run(rules), 0);
  assert.equal(existsSync(mark), true);
  assert.throws(() => fence(false, [], ['/no/such/home']));
});

test('samples are online, so the data beside them is closed', onMac, (t) => {
  const home = aHome(t);
  const data = join(home, OPEN);
  const read = (before: string[]) => {
    const [first = '', ...rest] = [...before, '/bin/cat'];
    return spawnSync(first, [...rest, join(data, 'here.txt')]).status;
  };
  assert.equal(read(fence(true, [], [home])), 0);
  assert.notEqual(read(fence(true, [data], [home])), 0);
  // Before there is any data, its place is closed already.
  const rules = fence(true, [join(home, 'later')], [home]);
  assert.ok(rules.join().includes('/[lL][aA][tT][eE][rR](/|$)'));
});

test('the home folder of the account is closed, whatever a variable says', () => {
  const { homedir } = userInfo();
  const before = process.env.HOME;
  try {
    process.env.HOME = '/private/tmp';
    const rules = fence(false).join('\n');
    assert.ok(rules.includes('/private/tmp/'));
    assert.ok(rules.includes(homedir.split('/').at(-1) ?? '?'));
  } finally {
    process.env.HOME = before;
  }
});
