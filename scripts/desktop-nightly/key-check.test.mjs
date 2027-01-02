import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  createKeyCheck,
  entriesIn,
  NEWER_KEY,
  OLDER_KEY,
  plain,
} from './key-check.mjs';
import { wayOf, WITHOUT_CHAT, withOwnEngine } from './older-engine.mjs';

const CHAIN = '/Users/made-up/Library/Keychains/signed-use.keychain-db';
const HOSTED = {
  GITHUB_ACTIONS: 'true',
  RUNNER_ENVIRONMENT: 'github-hosted',
};
const item = ({ account, made }, service = 'com.tutur3u.lumen') =>
  `keychain: "${CHAIN}"\nclass: "genp"\nattributes:\n    "acct"<blob>="${account}"\n    "cdat"<timedate>=0x3230  "${made}\\000"\n    "svce"<blob>="${service}"\n`;

/** An engine and a keychain of macOS, as far as the check sees them. */
async function pretend(t) {
  const it = {
    chain: [],
    given: [],
    slots: {},
    /** What is wrong with the engine, by the part that is asked for. */
    fault: {},
    /** What a removal says, and what it leaves behind. */
    removed: { keychainChecked: true },
    leaves: [],
    default: `    "${CHAIN}"\n`,
    list: `    "${CHAIN}"\n`,
    dump: null,
  };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const [, , , provider, part, slot] = request.url.split('/');
    const asked = slot ? 'remove' : (part ?? 'keys');
    const answer = (status, value) =>
      response.writeHead(status).end(value === '' ? '' : JSON.stringify(value));
    if (it.fault[asked]) return answer(...it.fault[asked]);
    if (asked === 'keys')
      return answer(200, {
        store: 'keychain',
        providers: [OLDER_KEY, NEWER_KEY].map((name) => ({
          name,
          active: it.slots[name] ?? null,
          slots: it.slots[name] ? [{ id: it.slots[name], set: true }] : [],
        })),
      });
    if (asked === 'remove') {
      assert.equal(request.method, 'DELETE');
      assert.equal(slot, it.slots[provider]);
      if (!it.leaves.includes('slot')) delete it.slots[provider];
      if (!it.leaves.includes('entry'))
        it.chain = it.chain.filter(
          ({ account }) => !account.includes(`:${provider}.${slot}:`)
        );
      return answer(200, it.removed);
    }
    if (asked === 'slots') {
      it.given.push(JSON.parse(body).value);
      it.slots[provider] = `id${it.given.length}`;
      it.chain.push({
        account: `folder:${provider}.${it.slots[provider]}:g${it.given.length}`,
        made: `2027010207${10 + it.given.length}00Z`,
      });
      return answer(200, { id: it.slots[provider] });
    }
    const has = it.chain.some(({ account }) =>
      account.includes(`:${provider}`)
    );
    return has
      ? answer(200, { ok: true })
      : answer(400, { error: 'key_missing' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  it.security = (command) => {
    if (command === 'default-keychain') return it.default;
    if (command === 'list-keychains') return it.list;
    assert.equal(command, 'dump-keychain');
    return it.dump ?? it.chain.map((one) => item(one)).join('');
  };
  it.session = (pid) => ({
    origin: `http://127.0.0.1:${server.address().port}`,
    secret: 'made-up',
    pid,
  });
  it.keys = (more) =>
    createKeyCheck({
      keychain: CHAIN,
      security: it.security,
      env: HOSTED,
      platform: 'darwin',
      ...more,
    });
  return it;
}

/** It fails with this word, and nothing of the error holds a key. */
async function refuses(it, action, word, said) {
  await assert.rejects(action, (error) => {
    assert.equal(error.word, word, error.message);
    assert.match(error.message, said);
    const all = `${error.message} ${error.stack} ${JSON.stringify(error)} ${error.cause}`;
    for (const key of it.given) assert.ok(!all.includes(key));
    return true;
  });
}

test('a key of each version is found by the next engine', async (t) => {
  const it = await pretend(t);
  const lines = [];
  for (const name of ['log', 'error', 'warn', 'info'])
    t.mock.method(console, name, (...args) => lines.push(args.join(' ')));
  const keys = it.keys();
  keys.assertFresh();
  const older = await keys.save(it.session(1), OLDER_KEY);
  await keys.find(it.session(2), older);
  const newer = await keys.save(it.session(2), NEWER_KEY);
  await keys.find(it.session(3), older);
  await keys.find(it.session(3), newer);
  keys.assertRan(
    ...[`save ${OLDER_KEY}`, `find ${OLDER_KEY}`, `save ${NEWER_KEY}`],
    ...[`find ${OLDER_KEY}`, `find ${NEWER_KEY}`]
  );
  // Made up, another one each time, and in nothing that comes back.
  assert.equal(new Set(it.given).size, 2);
  for (const key of it.given) {
    assert.match(key, /^sk-made-up-[0-9a-f-]{36}$/u);
    assert.ok(!JSON.stringify([older, newer, lines]).includes(key));
  }
});

test('an engine that finds no keychain is red', async (t) => {
  for (const [part, answer, said] of [
    ['slots', [503, { error: 'keychain_unavailable' }], /503 keychain_unava/u],
    ['slots', [500, ''], /not saved: 500/u],
  ]) {
    const it = await pretend(t);
    it.fault[part] = answer;
    await refuses(it, it.keys().save(it.session(1), OLDER_KEY), 'RED', said);
  }
  // It says yes, but the keychain of the person has nothing.
  const it = await pretend(t);
  it.dump = '';
  await refuses(
    it,
    it.keys().save(it.session(1), OLDER_KEY),
    'RED',
    /exactly this one key/u
  );
  // It was saved before, and the next engine gets no answer from the keychain.
  const next = await pretend(t);
  const keys = next.keys();
  const kept = await keys.save(next.session(1), OLDER_KEY);
  next.fault.allow = [503, { error: 'keychain_unavailable' }];
  await refuses(
    next,
    keys.find(next.session(2), kept),
    'RED',
    /cannot be read: 503 keychain_unavailable/u
  );
});

test('a key in another place than the keychain is red', async (t) => {
  const it = await pretend(t);
  const keys = it.keys();
  const kept = await keys.save(it.session(1), OLDER_KEY);
  const provider = (name, slot) => ({
    name,
    active: slot,
    slots: [{ id: slot, set: true }],
  });
  for (const store of ['file', undefined]) {
    it.fault.keys = [200, { store, providers: [provider('openai', 'id1')] }];
    const found = keys.find(it.session(2), kept);
    await refuses(it, found, 'RED', /another place/u);
  }
});

test('a missing, wrong or changed key is red', async (t) => {
  const changes = [
    [(it) => (it.slots = {}), /not found/u],
    [(it) => (it.slots.openai = 'id9'), /Another key is in use/u],
    [(it) => (it.chain = []), /another key than the saved/u],
    [(it) => (it.chain[0].made = '20270102080000Z'), /another key than/u],
    [
      (it) => (it.chain[0].account = 'folder:openai.id1:g9'),
      /another key than/u,
    ],
    [
      (it) => it.chain.push({ account: 'folder:openai.id2:g2', made: 'x' }),
      /another key than/u,
    ],
  ];
  for (const [change, said] of changes) {
    const it = await pretend(t);
    const keys = it.keys();
    const kept = await keys.save(it.session(1), OLDER_KEY);
    change(it);
    await refuses(it, keys.find(it.session(2), kept), 'RED', said);
    assert.throws(() => keys.assertRan('save openai', 'find openai'), {
      word: 'RED',
    });
  }
});

test('an empty or unclear answer is red', async (t) => {
  for (const answer of [
    [200, ''],
    [200, {}],
    [200, { store: 'keychain', providers: [] }],
    [200, { store: 'keychain', providers: [{ name: 'openai' }] }],
    [401, { error: 'unauthorized' }],
  ]) {
    const it = await pretend(t);
    const keys = it.keys();
    const kept = await keys.save(it.session(1), OLDER_KEY);
    it.fault.keys = answer;
    const said = /does not say which keys/u;
    await refuses(it, keys.find(it.session(2), kept), 'RED', said);
    await refuses(it, keys.save(it.session(2), NEWER_KEY), 'RED', said);
  }
  const it = await pretend(t);
  const keys = it.keys();
  const kept = await keys.save(it.session(1), OLDER_KEY);
  // An engine that repeats the key in its answer is not quoted.
  it.fault.allow = [500, { error: it.given[0] }];
  const said = /cannot be read: an unclear answer$/u;
  await refuses(it, keys.find(it.session(2), kept), 'RED', said);
  it.fault = {};
  it.dump = `${item(it.chain[0])}keychain: "x"\n    "svce"<blob>="com.tutur3u.lumen"\n`;
  await refuses(
    it,
    keys.find(it.session(2), kept),
    'RED',
    /cannot be read in/u
  );
  it.security = () => {
    throw new Error(`security: ${it.given[0]}`);
  };
  const broken = it.keys({ security: (...args) => it.security(...args) });
  await refuses(it, broken.find(it.session(2), kept), 'RED', /gave no answer/u);
  // Nobody listens there.
  const gone = { ...it.session(2), origin: 'http://127.0.0.1:1' };
  await refuses(it, keys.find(gone, kept), 'RED', /gave no answer/u);
});

test('a look that never ran is red', async (t) => {
  const it = await pretend(t);
  const keys = it.keys();
  const isRed = { word: 'RED' };
  assert.throws(() => keys.assertRan('save openai'), isRed);
  assert.throws(() => keys.assertRan(), isRed);
  const kept = await keys.save(it.session(1), OLDER_KEY);
  assert.throws(() => keys.assertRan('save openai', 'find openai'), isRed);
  await refuses(it, keys.find(it.session(2), undefined), 'RED', /No key was/u);
  // The engine that saved it still has it in memory, so that is no proof.
  await refuses(it, keys.find(it.session(1), kept), 'RED', /same engine/u);
  await refuses(it, keys.find(it.session(), kept), 'RED', /same engine/u);
});

test('a key that is there before is never taken for ours', async (t) => {
  const it = await pretend(t);
  const keys = it.keys();
  await keys.save(it.session(1), OLDER_KEY);
  const said = /has a key before/u;
  await refuses(it, keys.save(it.session(1), OLDER_KEY), 'RED', said);
  it.slots = {};
  await refuses(
    it,
    keys.save(it.session(1), OLDER_KEY),
    'RED',
    /Without a key, the engine says: 200/u
  );
  assert.throws(() => keys.assertFresh(), { word: 'NOT TESTED' });
});

test('nothing is saved outside a hosted Mac with its own keychain', async (t) => {
  const person = '    "/Users/made-up/Library/Keychains/login.keychain-db"\n';
  for (const [change, more] of [
    [{}, { env: {} }],
    [{}, { env: { ...HOSTED, RUNNER_ENVIRONMENT: 'self-hosted' } }],
    [{}, { platform: 'linux' }],
    [{ default: person }, {}],
    [{ default: '' }, {}],
    [{ list: `    "${CHAIN}"\n${person}` }, {}],
  ]) {
    const it = Object.assign(await pretend(t), change);
    const keys = it.keys(more);
    assert.throws(() => keys.assertFresh(), { word: 'NOT TESTED' });
    const saved = keys.save(it.session(1), OLDER_KEY);
    await refuses(it, saved, 'NOT TESTED', /hosted|Another keychain/u);
    assert.deepEqual(it.given, []);
  }
});

test('a removed key is gone, and the other one stays', async (t) => {
  const it = await pretend(t);
  const keys = it.keys();
  const older = await keys.save(it.session(1), OLDER_KEY);
  const newer = await keys.save(it.session(1), NEWER_KEY);
  const first = await keys.remove(it.session(2), older);
  await keys.find(it.session(2), newer);
  const second = await keys.remove(it.session(2), newer);
  await keys.gone(it.session(3), first);
  await keys.gone(it.session(3), second);
  assert.deepEqual(it.chain, []);
  const ran = [
    ...[`save ${OLDER_KEY}`, `save ${NEWER_KEY}`, `remove ${OLDER_KEY}`],
    ...[`find ${NEWER_KEY}`, `remove ${NEWER_KEY}`, `gone ${OLDER_KEY}`],
  ];
  assert.throws(() => keys.assertRan(...ran), { word: 'RED' });
  keys.assertRan(...ran, `gone ${NEWER_KEY}`);
  for (const key of it.given)
    assert.ok(!JSON.stringify([first, second]).includes(key));
});

test('a key that is not removed, or still answers, is red', async (t) => {
  const waits = { keychainChecked: false, removal: 'made-up' };
  for (const [change, said] of [
    [{ fault: { remove: [409, { error: 'key_in_use' }] } }, /409 key_in_use/u],
    [{ fault: { remove: [500, ''] } }, /not removed: 500/u],
    [{ fault: { remove: [200, ''] } }, /does not confirm/u],
    [{ removed: {} }, /does not confirm/u],
    [{ removed: waits }, /does not confirm/u],
    [{ removed: { keychainChecked: true, removed: false } }, /not confirm/u],
    [{ leaves: ['slot', 'entry'] }, /still in use/u],
    [{ leaves: ['slot'] }, /still in use/u],
    [{ leaves: ['entry'] }, /still in the keychain/u],
    [{ fault: { allow: [200, { ok: true }] } }, /still answers: 200/u],
    [{ fault: { allow: [200, ''] } }, /still answers: 200/u],
    [{ fault: { allow: [503, ''] } }, /still answers: 503/u],
    [{ slots: {} }, /no key to remove/u],
    [{ chain: [] }, /no key to remove/u],
  ]) {
    const it = await pretend(t);
    const keys = it.keys();
    const kept = await keys.save(it.session(1), OLDER_KEY);
    Object.assign(it, change);
    await refuses(it, keys.remove(it.session(2), kept), 'RED', said);
    assert.throws(() => keys.assertRan('save openai', 'remove openai'), {
      word: 'RED',
    });
  }
});

test('a key that comes back after a new start is red', async (t) => {
  const slot = { id: 'id1', set: false };
  const listed = { name: OLDER_KEY, active: null, slots: [slot] };
  for (const [change, said] of [
    [(it, old) => Object.assign(it, old), /still in use/u],
    [(it, { chain }) => (it.chain = chain), /still in the keychain/u],
    [
      (it) =>
        (it.fault.keys = [200, { store: 'keychain', providers: [listed] }]),
      /still in the list/u,
    ],
    [(it) => (it.fault.keys = [200, '']), /does not say which keys/u],
    [(it) => (it.fault.allow = [200, { ok: true }]), /still answers: 200/u],
  ]) {
    const it = await pretend(t);
    const keys = it.keys();
    const kept = await keys.save(it.session(1), OLDER_KEY);
    const old = { slots: { ...it.slots }, chain: [...it.chain] };
    const removed = await keys.remove(it.session(2), kept);
    // The engine that removed it is no proof, and neither is a saved key.
    await refuses(it, keys.gone(it.session(2), removed), 'RED', /same engine/u);
    await refuses(it, keys.gone(it.session(3), kept), 'RED', /No key was/u);
    await refuses(it, keys.gone(it.session(3)), 'RED', /No key was/u);
    change(it, old);
    await refuses(it, keys.gone(it.session(3), removed), 'RED', said);
  }
});

test('only codes of the engine are repeated, and only its keys are read', () => {
  assert.equal(plain('409 key_denied'), '409 key_denied');
  for (const other of ['', '200 sk-made-up-1', '200 a b', 'undefined'])
    assert.equal(plain(other), 'an unclear answer');
  const one = { account: 'folder:openai:g1', made: '20270102070000Z' };
  assert.deepEqual(entriesIn(item(one, 'com.example.other')), []);
  assert.equal(entriesIn(item(one) + item(one, 'com.example')).length, 1);
});

test('one named version alone may go without its chat', () => {
  assert.equal(WITHOUT_CHAT, '1.1.26123103');
  assert.match(wayOf('1.1.27010203', 'ready'), /running app/u);
  assert.match(wayOf(WITHOUT_CHAT, 'ready'), /running app/u);
  assert.match(wayOf(WITHOUT_CHAT, 'failed'), /engine of the older app alone/u);
  for (const [version, state] of [
    ['1.1.0', 'failed'],
    ['1.1.27010203', 'failed'],
    ['', 'failed'],
    [WITHOUT_CHAT, null],
  ])
    assert.throws(() => wayOf(version, state), { word: 'NOT TESTED' });
});

/** Talks as the guardian of an engine does, with the faults that are asked for. */
const GUARDIAN = `#!${process.execPath}
const { writeFileSync, statSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const [, , command, port, keychain, log] = process.argv;
const E = process.env, wrong = '@FAULT@';
if (command !== 'desktop-guardian' || keychain !== 'keychain' || statSync(log).size !== 0 || (statSync(log).mode & 0o777) !== 0o600 || E.HOME !== '/made/up' || Object.keys(E).some((name) => !/^(HOME|TMPDIR|LUMEN_HOME|LUMEN_OFFLINE|__CF.*)$/.test(name))) process.exit(3);
if (wrong === 'ends') process.exit(7);
require('node:http').createServer((request, response) => response.writeHead(request.headers['x-lumen-token'] === 'made-up' ? 200 : 401).end('{}')).listen(Number(port), '127.0.0.1', () => {
  writeFileSync(join(E.LUMEN_HOME, 'session-token'), 'made-up\\n');
  writeFileSync(join(E.LUMEN_HOME, 'lumen.pid'), JSON.stringify({ pid: process.pid, port: Number(port) }));
  process.stdout.write(process.pid + '\\n');
});
process.stdin.on('end', () => { rmSync(join(E.LUMEN_HOME, 'lumen.pid')); process.exit(0); }).resume();
`;
test('the older engine runs alone, as its app starts it, and always ends', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'older-engine-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const program = join(root, 'engine');
  const folder = join(root, 'Lumen');
  const place = { program, folder, home: '/made/up' };
  const write = (fault) => {
    writeFileSync(program, GUARDIAN.replace('@FAULT@', fault));
    chmodSync(program, 0o755);
  };
  const isGone = (pid) => {
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  };
  write('');
  let pid;
  const said = await withOwnEngine(place, (session) => {
    pid = session.pid;
    return 'done';
  });
  assert.equal(said, 'done');
  isGone(pid);
  await assert.rejects(
    withOwnEngine(place, (session) => {
      pid = session.pid;
      throw new Error('stopped');
    }),
    /stopped/u
  );
  isGone(pid);
  write('ends');
  await assert.rejects(
    withOwnEngine(place, () => assert.fail('It did not start')),
    // The number that it ended with is not taken for a process.
    { word: 'NOT TESTED', message: 'The older engine did not start' }
  );
});

test('the check of Nightly looks for both keys, before and after', () => {
  const check = readFileSync(
    join(import.meta.dirname, 'chat-check.mjs'),
    'utf8'
  );
  const from = (name) =>
    check.split(`async function ${name}(`)[1].split('\n}\n')[0];
  // On the page of the chat, the app would start its own engine once more.
  assert.match(from('olderKey'), /openTasks\(started\)[^]*withOwnEngine\(/u);
  for (const name of ['tryIt', 'update'])
    assert.match(
      from(name),
      /kept = await olderKey\(started\)[^]*useChat\(started, kept\)/u
    );
  assert.match(
    from('useChat'),
    /keys\.find\(session, older\)[^]*keys\.save\(session, NEWER_KEY\)[^]*Started\.open[^]*session = await assertEngine\(\)[^]*for \(const one of \[older, newer\]\)[^]*keys\.remove\(session, one\)[^]*Started\.open[^]*session = await assertEngine\(\)[^]*keys\.gone\(session, one\)[^]*keys\.assertRan\(/u
  );
  assert.match(
    from('prepare'),
    /newKeychain\(\)[^]*keys\.assertFresh\(\)[^]*install\(/u
  );
});
