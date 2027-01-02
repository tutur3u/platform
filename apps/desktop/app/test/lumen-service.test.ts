import assert from 'node:assert/strict';
import {
  closeSync,
  existsSync,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { setLocked } from '../src/main/lock/state.ts';
import { aService, contents, giveSamples } from './lumen-service-help.ts';
import {
  aFolder,
  aProgram,
  isRunning,
  later,
  letSay,
  runningOf,
  until,
} from './lumen-help.ts';
const noWindows = { skip: process.platform === 'win32', timeout: 60_000 };

test(
  'nothing starts by itself, and two calls share one engine',
  noWindows,
  async (t) => {
    const { service, folder, program, checks } = aService(t);
    const before = service.session;
    assert.equal(before, null);
    assert.equal(existsSync(folder), false);
    assert.equal(checks.count, 0);
    assert.equal(await service.maySend(), false);

    assert.deepEqual(await Promise.all([service.open(), service.open()]), [
      true,
      true,
    ]);
    const { session } = service;
    assert.ok(session);
    // The guardian, the engine and what the engine started, once each.
    assert.equal(
      runningOf(program).filter((line) => line.includes('stand-in.cjs')).length,
      1
    );
    assert.equal(await service.open(), true);
    assert.equal(service.session, session);
    assert.equal(await service.maySend(), true);

    // It has heard before its start that it reaches nobody else.
    const answer = await fetch(`${session.origin}/api/meta`, {
      headers: { 'x-lumen-token': session.secret },
    });
    const { env } = (await answer.json()) as { env: Record<string, string> };
    assert.equal(env.LUMEN_OFFLINE, '1');

    await service.close();
    assert.equal(service.session, null);
    assert.deepEqual(runningOf(program), []);
  }
);

test('without a clear yes there is no engine', noWindows, async (t) => {
  const { service, folder, checks } = aService(t);
  for (const why of ['arguments', 'signature', 'slow', 'source']) {
    checks.why = why;
    assert.equal(await service.open(), false, why);
    assert.equal(existsSync(folder), false, why);
  }
  const broken = aService(t, {
    refused: () => Promise.reject(new Error('no answer')),
  });
  assert.equal(await broken.service.open(), false);
  assert.equal(existsSync(broken.folder), false);
});

test(
  'a yes that is taken back during the start ends the engine',
  noWindows,
  async (t) => {
    let count = 0;
    const { service, program } = aService(t, {
      refused: async () => (++count > 1 ? 'signature' : null),
    });
    assert.equal(await service.open(), false);
    assert.equal(count, 2);
    assert.equal(service.session, null);
    assert.deepEqual(runningOf(program), []);
  }
);

test(
  'an engine that is another one is ended before anybody can use it',
  noWindows,
  async (t) => {
    for (const says of [
      { desktopService: undefined },
      { desktopService: '1' },
      { desktopService: 2 },
      { background: undefined },
      { background: true },
      { background: 0 },
      { format: undefined },
      { format: 22 },
      { format: 24 },
      { format: '23' },
      { version: '0.0.2' },
    ]) {
      const { service, data, program } = aService(t);
      // A field without a value is not in the answer at all.
      const told = Object.fromEntries(
        Object.entries(says).map(([name, value]) => [name, value ?? null])
      );
      letSay(data, 'meta.json', told);
      assert.equal(await service.open(), false, JSON.stringify(says));
      assert.equal(service.session, null);
      assert.deepEqual(runningOf(program), []);
    }
    // A run from source knows neither number, but still what the engine is.
    const none = { version: null, format: null };
    const right = aService(t, { contract: none });
    assert.equal(await right.service.open(), true);
    const wrong = aService(t, { contract: none });
    letSay(wrong.data, 'meta.json', { desktopService: 0 });
    assert.equal(await wrong.service.open(), false);
    const busy = aService(t, { contract: none });
    letSay(busy.data, 'meta.json', { background: true });
    assert.equal(await busy.service.open(), false);
  }
);

test(
  'after a crash nobody keeps its secret, and the next call starts another',
  noWindows,
  async (t) => {
    const { service, pid } = aService(t);
    assert.equal(await service.open(), true);
    const secret = service.session?.secret;
    const first = pid();
    process.kill(first, 'SIGKILL');
    assert.ok(await until(() => service.session === null));
    assert.equal(await service.maySend(), false);
    assert.equal(await service.open(), true);
    assert.notEqual(service.session?.secret, secret);
    assert.notEqual(pid(), first);
    assert.equal(isRunning(first), false);
  }
);

test(
  'a lock ends a start that is under way, and none begins behind it',
  noWindows,
  async (t) => {
    const { service, data, program } = aService(t);
    const opening = service.open();
    assert.ok(await until(() => existsSync(data)));
    setLocked(true);
    assert.equal(await opening, false);
    assert.equal(service.session, null);
    assert.ok(await until(() => runningOf(program).length === 0));
    assert.equal(await service.open(), false);
    assert.deepEqual(runningOf(program), []);

    setLocked(false);
    assert.equal(await service.open(), true);
    const { session } = service;
    // It may be writing an answer, so a lock leaves one that runs alone.
    setLocked(true);
    await sleep(50);
    assert.equal(service.session, session);
  }
);

test('closing during the start leaves nothing', noWindows, async (t) => {
  const { service, data, program } = aService(t);
  const opening = service.open();
  assert.ok(await until(() => existsSync(data)));
  await service.close();
  assert.equal(await opening, false);
  assert.equal(service.session, null);
  assert.deepEqual(runningOf(program), []);
  assert.equal(await service.open(), true);
});

test(
  'files of the app that have changed end it, a busy computer does not',
  noWindows,
  async (t) => {
    const { service, checks, program } = aService(t);
    assert.equal(await service.open(), true);
    const now = Date.now;
    t.after(() => {
      Date.now = now;
    });
    checks.why = 'signature';
    // Asked a moment ago, so that answer still counts.
    assert.equal(await service.maySend(), true);
    Date.now = () => now() + 11 * 60_000;
    checks.why = 'slow';
    assert.equal(await service.maySend(), true);
    // A key needs a clear yes, not only no clear no.
    assert.equal(await service.maySendKey(), false);
    checks.why = null;
    assert.equal(await service.maySendKey(), true);
    // Asked a moment ago, so it takes as long again until it is asked anew.
    Date.now = () => now() + 22 * 60_000;
    checks.why = 'signature';
    assert.equal(await service.maySend(), false);
    assert.equal(service.session, null);
    assert.ok(await until(() => runningOf(program).length === 0));
  }
);

test(
  'a running answer is asked about before the window closes',
  noWindows,
  async (t) => {
    const { service, data, asked, checks } = aService(t);
    assert.equal(await service.mayClose(), true);
    assert.equal(await service.open(), true);
    letSay(data, 'answers.json', [{ state: 'done' }]);
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 0);
    for (const state of ['waiting', 'writing']) {
      letSay(data, 'answers.json', [{ state: 'done' }, { state }]);
      checks.button = 0;
      assert.equal(await service.mayClose(), false, state);
      checks.button = 1;
      assert.equal(await service.mayClose(), true, state);
    }
    assert.equal(asked.length, 4);
    for (const { message } of asked) assert.match(message, /still writing/);
    // An answer that nobody can read may stand for one that is being written.
    letSay(data, 'answers.json', { state: 'done' });
    checks.button = 0;
    assert.equal(await service.mayClose(), false);
    assert.equal(asked.at(-1)?.message, 'Chat isn’t responding.');

    const other = aService(t, { language: 'vi' });
    assert.equal(await other.service.open(), true);
    letSay(other.data, 'answers.json', [{ state: 'writing' }]);
    await other.service.mayClose();
    assert.match(other.asked[0]?.message ?? '', /đang viết/);
  }
);

test(
  'an engine that is late is asked once more, and nobody is told that it writes',
  noWindows,
  async (t) => {
    const { service, data, asked, checks } = aService(t);
    assert.equal(await service.open(), true);
    const silent = () =>
      JSON.parse(readFileSync(join(data, 'silent.json'), 'utf8'));
    // The second answer counts, and the person sees no question.
    letSay(data, 'silent.json', 1);
    assert.equal(await service.mayClose(), true);
    assert.equal(silent(), 0);
    assert.equal(asked.length, 0);
    // It is late, and it does write.
    letSay(data, 'answers.json', [{ state: 'writing' }]);
    letSay(data, 'silent.json', 1);
    assert.equal(await service.mayClose(), false);
    assert.match(asked[0]?.message ?? '', /still writing/);
    // It never answers. It is asked twice, and the person decides.
    letSay(data, 'silent.json', 5);
    assert.equal(await service.mayClose(), false);
    assert.equal(silent(), 3);
    checks.button = 1;
    assert.equal(await service.mayClose(), true);
    assert.equal(silent(), 1);
    assert.deepEqual(
      asked.slice(1).map(({ message }) => message),
      ['Chat isn’t responding.', 'Chat isn’t responding.']
    );
    assert.deepEqual(asked[1]?.buttons, ['Go back', 'Leave anyway']);

    const other = aService(t, { language: 'vi' });
    assert.equal(await other.service.open(), true);
    letSay(other.data, 'silent.json', 2);
    assert.equal(await other.service.mayClose(), false);
    assert.equal(other.asked[0]?.message, 'Chat không phản hồi.');
  }
);

test(
  'an engine that ends while the window closes brings no question',
  noWindows,
  async (t) => {
    const { service, data, asked, pid } = aService(t);
    assert.equal(await service.open(), true);
    letSay(data, 'silent.json', 9);
    const closing = service.mayClose();
    assert.ok(
      await until(() => readFileSync(join(data, 'silent.json'), 'utf8') !== '9')
    );
    process.kill(pid(), 'SIGKILL');
    assert.equal(await closing, true);
    assert.equal(asked.length, 0);
  }
);

test(
  'each start gets a new record that only this person can read',
  noWindows,
  async (t) => {
    const { service, folder } = aService(t);
    mkdirSync(folder, { recursive: true });
    const elsewhere = join(aFolder(t), 'elsewhere');
    // It leads to a file that isn't there, and nobody makes it.
    symlinkSync(elsewhere, join(folder, 'engine.log'));
    assert.equal(await service.open(), true);
    const log = join(folder, 'engine.log');
    const record = openSync(log, 'r+');
    try {
      assert.equal(fstatSync(record).mode & 0o777, 0o600);
      assert.equal(existsSync(elsewhere), false);
      await service.close();
      ftruncateSync(record);
      writeSync(record, 'the last start', 0);
    } finally {
      closeSync(record);
    }
    assert.equal(await service.open(), true);
    assert.equal(
      readFileSync(join(folder, 'engine.previous.log'), 'utf8'),
      'the last start'
    );
  }
);

test(
  'data that was kept here and is gone gets no new data in its place',
  noWindows,
  async (t) => {
    const { service, folder, data, program } = aService(t);
    assert.equal(await service.open(), true);
    await service.close();
    assert.ok(existsSync(join(folder, 'kept-data')));

    renameSync(data, join(folder, 'moved'));
    const before = contents(folder);
    assert.equal(await service.open(), false);
    assert.equal(existsSync(data), false);
    assert.deepEqual(contents(folder), before);
    // The folder is there again, but what was in it is not.
    mkdirSync(data);
    later(t, 3_000);
    assert.equal(await service.open(), false);
    assert.deepEqual(readdirSync(data), []);
    assert.deepEqual(contents(folder), before);
    assert.deepEqual(runningOf(program), []);

    renameSync(join(folder, 'moved/lumen.db'), join(data, 'lumen.db'));
    later(t, 3_000);
    assert.equal(await service.open(), true);
  }
);

test('what an older version opened is missed as well', noWindows, async (t) => {
  const { service, folder, data } = aService(t);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'used'), '1 1');
  assert.equal(await service.open(), false);
  assert.equal(existsSync(data), false);
  assert.deepEqual(contents(folder), [['used', '1 1']]);
});

test(
  'an engine that refuses damaged data leaves it as it was',
  noWindows,
  async (t) => {
    const { service, data, program } = aService(t, {
      engine: aProgram(t, 'process.exit(74);'),
    });
    mkdirSync(join(data, 'workspaces/one'), { recursive: true });
    writeFileSync(join(data, 'lumen.db'), 'not a database');
    writeFileSync(join(data, 'workspaces/one/lumen.db'), 'made up');
    writeFileSync(join(data, 'lumen.pid'), '{"pid":0}');
    // They are for a first start, so nothing comes beside data that is there.
    giveSamples(program);
    const before = contents(data);
    for (const time of ['first', 'again']) {
      assert.equal(await service.open(), false, time);
      assert.equal(service.session, null);
      assert.deepEqual(contents(data), before, time);
    }
    assert.deepEqual(runningOf(program), []);
  }
);
