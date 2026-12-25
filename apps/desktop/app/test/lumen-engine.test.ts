import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  DATABASE_MISSING,
  type EngineOptions,
  endLeftOver,
  isLeftOut,
  ownPort,
  type Session,
  startEngine,
  surroundings,
} from '../src/main/lumen/engine.ts';
import {
  aFolder,
  aProgram,
  isOlder,
  isRunning,
  REAL_ENGINE,
  until,
} from './lumen-help.ts';

const noWindows = { skip: process.platform === 'win32' };
const withReal = {
  skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
  timeout: 300_000,
};

const pidIn = (folder: string): number =>
  JSON.parse(readFileSync(join(folder, 'data/lumen.pid'), 'utf8')).pid;

/** A test that fails must end its engine too, or the run would not finish. */
async function anEngine(
  t: test.TestContext,
  options: Omit<EngineOptions, 'keychain'>
) {
  const engine = await startEngine({ ...options, keychain: false });
  t.after(() => engine.stop());
  return engine;
}

async function ask(
  { origin, secret }: Session,
  path: string,
  body?: object
): Promise<{ status: number; value: any }> {
  const response = await fetch(`${origin}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-lumen-token': secret, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: response.status, value: await response.json() };
}

test('stopping ends the engine and what it started', noWindows, async (t) => {
  const folder = aFolder(t);
  const engine = await anEngine(t, {
    folder,
    program: aProgram(t),
  });
  const { value } = await ask(await engine.ready, 'meta');
  const pid = pidIn(folder);
  assert.ok(isRunning(pid) && isRunning(value.helper));
  await engine.stop();
  assert.equal(isRunning(pid), false);
  assert.ok(await until(() => !isRunning(value.helper)));
});

/** Its engine does not end when it is asked to. */
const aStubbornProgram = (t: test.TestContext) =>
  aProgram(
    t,
    readFileSync(join(dirname(aProgram(t)), 'stand-in.cjs'), 'utf8').replace(
      'process.env.STUBBORN',
      'true'
    )
  );

test('an engine that will not stop is ended by force', noWindows, async (t) => {
  const folder = aFolder(t);
  const program = aStubbornProgram(t);
  const engine = await anEngine(t, { folder, program });
  await engine.ready;
  const pid = pidIn(folder);
  const before = Date.now();
  await engine.stop();
  assert.equal(isRunning(pid), false);
  const took = Date.now() - before;
  assert.ok(took >= 2_000 && took < 5_000, `${took} ms`);
});

const parentOf = (pid: number) =>
  Number(
    execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], {
      encoding: 'utf8',
    })
  );

async function anApp(folder: string, program: string) {
  const app = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('./lumen-dies.ts', import.meta.url)),
      folder,
      program,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const [said] = await once(app.stdout, 'data');
  assert.equal(String(said).trim(), 'ready');
  const pid = pidIn(folder);
  assert.ok(isRunning(pid));
  return { app, pid };
}

/** `kill -9` gives the app no chance to do anything. */
async function killTheApp(t: test.TestContext, program: string) {
  const { app, pid } = await anApp(aFolder(t), program);
  app.kill('SIGKILL');
  assert.ok(await until(() => !isRunning(pid)), 'the engine outlived the app');
}

test('the engine goes when the app is killed', noWindows, (t) =>
  killTheApp(t, aProgram(t))
);

test('a stuck engine goes too when the app is killed', noWindows, (t) =>
  killTheApp(t, aStubbornProgram(t))
);

test('the app hears when the engine crashes', noWindows, async (t) => {
  const folder = aFolder(t);
  const engine = await anEngine(t, {
    folder,
    program: aProgram(t),
  });
  await engine.ready;
  process.kill(pidIn(folder), 'SIGKILL');
  await engine.gone;
});

test(
  'only an engine of ours that was left behind is ended',
  noWindows,
  async (t) => {
    // The name of a person or a folder can have any letters on a Mac.
    const isMac = process.platform === 'darwin';
    for (const name of ['Lumen', ...(isMac ? ['Ứng dụng của tôi 🌊'] : [])]) {
      const program = join(aFolder(t), name, 'lumen');
      const leave = async (place: string) => {
        const left = spawn('/bin/sleep', ['600'], {
          argv0: `${place} start --port 50000`,
          detached: true,
          stdio: 'ignore',
        });
        t.after(() => left.kill('SIGKILL'));
        await once(left, 'spawn');
        return left;
      };
      const [ours, other] = [await leave(program), await leave(`${program}-2`)];
      const gone = once(ours, 'exit');
      for (const { pid } of [other, ours])
        endLeftOver(aFolder(t), program, pid);
      assert.deepEqual(await gone, [null, 'SIGKILL'], name);
      assert.ok(isRunning(other.pid ?? 0), name);
    }
  }
);

test('an engine that cannot start is an error', noWindows, async (t) => {
  const answering = (answer: string) => `
    const { writeFileSync } = require('node:fs');
    const home = process.env.LUMEN_HOME, port = Number(process.argv[4]);
    const isKnown = (q) => q.headers['x-lumen-token'] === 'a'.repeat(43);
    require('node:http').createServer((q, r) => { ${answer} }).listen(port, '127.0.0.1', () => {
      writeFileSync(home + '/session-token', 'a'.repeat(43));
      writeFileSync(home + '/lumen.pid', JSON.stringify({ pid: process.pid, port, open: false }));
    });`;
  for (const [code, why] of [
    ['process.exit(3);', /./],
    // It answers everybody, so it is not Lumen or not safe.
    [answering('r.end(JSON.stringify({ dataDir: home }));'), /without its/],
    [
      answering(
        "r.statusCode = isKnown(q) ? 200 : 401; r.end(JSON.stringify({ dataDir: '/' }));"
      ),
      /another folder/,
    ],
  ] as const) {
    const engine = await anEngine(t, {
      folder: aFolder(t),
      program: aProgram(t, code),
    });
    await assert.rejects(engine.ready, { message: why });
    await engine.gone;
  }
  const missing = await anEngine(t, {
    folder: aFolder(t),
    program: join(aFolder(t), 'lumen'),
  });
  await assert.rejects(missing.ready);
});

test('the engine gets our folder and nothing it need not know', () => {
  const given = {
    HOME: '/Users/anna',
    LUMEN_HOME: '/Users/anna/.lumen',
    LUMEN_KEYCHAIN: 'on',
    NODE_OPTIONS: '--inspect',
    ELECTRON_RUN_AS_NODE: '1',
    DYLD_INSERT_LIBRARIES: '/tmp/x',
    LD_PRELOAD: '/tmp/x',
    OPENAI_API_KEY: 'x',
    PATH: '/tmp/evil',
  };
  const folder = '/data/Lumen';
  for (const keychain of [true, false]) {
    const env = surroundings({ folder, keychain }, given);
    assert.equal(env.LUMEN_HOME, join(folder, 'data'));
    // On a Mac the engine's guardian is told in another way, and says it.
    if (process.platform === 'darwin')
      assert.deepEqual(Object.keys(env).sort(), [
        'HOME',
        'LUMEN_HOME',
        'TMPDIR',
      ]);
    else assert.equal(env.LUMEN_KEYCHAIN, keychain ? undefined : 'off');
    assert.doesNotMatch(env.PATH ?? '', /evil/);
    assert.doesNotMatch(
      Object.keys(env).join(' '),
      /NODE_|ELECTRON|DYLD|LD_|API_KEY/
    );
    if (process.platform !== 'win32')
      assert.equal(env.HOME, keychain ? given.HOME : folder);
  }
});

test('names that change a program or open an account are left out', () => {
  for (const name of [
    ...['NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'BUN_BE_BUN', 'LUMEN_HOME'],
    ...['node_options', 'Lumen_Home', 'OPENAI_API_KEY', 'GITHUB_TOKEN'],
    ...['CLIENT_SECRET', 'DB_PASSWORD', 'api_key'],
  ])
    assert.equal(isLeftOut(name), true, name);
  for (const name of [
    ...['PATH', 'SystemRoot', 'ProgramFiles(x86)', 'PSModulePath', 'TEMP'],
    ...['MY_NODE_OPTIONS', 'BUNDLE', 'KEY', 'API_KEY_FILE', 'TOKEN_NAME'],
  ])
    assert.equal(isLeftOut(name), false, name);
});

test(
  'the first program does not make the engine run files',
  noWindows,
  async (t) => {
    const engine = await anEngine(t, {
      folder: aFolder(t),
      program: aProgram(t),
    });
    const { value } = await ask(await engine.ready, 'meta');
    assert.equal(value.env.BUN_BE_BUN, undefined);
    assert.equal(value.env.LUMEN_KEYCHAIN, 'off');
    await engine.stop();
  }
);

test('samples come with the app, once', noWindows, async (t) => {
  const folder = aFolder(t);
  const program = aProgram(t);
  const samples = join(dirname(program), 'samples');
  const name = `${'a'.repeat(64)}.zip`;
  mkdirSync(samples);
  for (const file of [name, 'readme.txt'])
    writeFileSync(join(samples, file), 'made up');
  const there = join(folder, 'data/sample-packs');
  const run = async () => {
    const engine = await anEngine(t, { folder, program });
    await engine.ready;
    await engine.stop();
  };
  await run();
  assert.deepEqual(readdirSync(there), [name]);
  // Somebody removed it, so it stays away.
  rmSync(join(there, name));
  await run();
  assert.deepEqual(readdirSync(there), []);
});

test('the port stays, unless another program has it', async (t) => {
  const folder = aFolder(t);
  const port = await ownPort(folder);
  assert.ok(port >= 49_152);
  assert.equal(await ownPort(folder), port);
  const other = createServer().listen(port, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  const next = await ownPort(folder);
  assert.notEqual(next, port);
  assert.equal(await ownPort(folder), next);
  // A port that somebody wrote there is not taken as it is.
  writeFileSync(join(folder, 'port'), '4747');
  assert.notEqual(await ownPort(folder), 4747);
  assert.equal(existsSync(join(folder, 'port.new')), false);
});

test('the port is written into its own file only', noWindows, async (t) => {
  const folder = aFolder(t);
  const elsewhere = join(aFolder(t), 'made-up.txt');
  writeFileSync(elsewhere, 'made up');
  for (const name of ['port', 'port.new'])
    symlinkSync(elsewhere, join(folder, name));
  const port = await ownPort(folder);
  assert.equal(readFileSync(elsewhere, 'utf8'), 'made up');
  assert.equal(await ownPort(folder), port);
  assert.equal(statSync(join(folder, 'port')).mode & 0o777, 0o600);
});

test(
  'real engine: a record survives, and nothing stays behind',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const digest = () =>
      createHash('sha256').update(readFileSync(program)).digest('hex');
    const before = digest();
    const folder = aFolder(t);
    const start = () => anEngine(t, { folder, program });

    const first = await start();
    const session = await first.ready;
    const made = await ask(session, 'collections', {
      name: 'Made up',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
    assert.ok(made.value.id, JSON.stringify(made));
    const record = await ask(session, `collections/${made.value.id}/records`, {
      data: { title: 'Buy rice' },
    });
    assert.ok(record.value.id, JSON.stringify(record));
    // The engine cannot replace itself inside our app.
    for (const [path, body] of [
      ['update/status', undefined],
      ['update/run', {}],
    ] as const)
      assert.equal((await ask(session, path, body)).status, 404, path);
    // Without the secret, or from a page elsewhere, there is no answer.
    const { origin, secret } = session;
    for (const headers of [
      {},
      { 'x-lumen-token': 'b'.repeat(43) },
      { 'x-lumen-token': secret, origin: 'https://tuturuuu.com' },
    ] as Record<string, string>[])
      assert.ok(
        [401, 403].includes(
          (await fetch(`${origin}/api/meta`, { headers })).status
        )
      );
    // A name that leads to this computer brings its own name along.
    const answerTo = (path: string, headers: Record<string, string>) =>
      new Promise((resolve, reject) =>
        get(origin + path, { headers, timeout: 5_000 })
          .on('response', (response) => {
            response.resume();
            resolve(response.statusCode);
          })
          .on('upgrade', (response, socket) => {
            socket.destroy();
            resolve(response.statusCode);
          })
          .on('timeout', () => reject(new Error(`no answer: ${path}`)))
          .on('error', reject)
      );
    const { host, port } = new URL(origin);
    const known = { host, 'x-lumen-token': secret };
    const foreign = { ...known, host: `example.com:${port}` };
    assert.equal(await answerTo('/api/meta', known), 200);
    assert.equal(await answerTo('/api/meta', foreign), 403);
    // The opening message of a socket gets the same answers, and no socket.
    const opening = {
      host,
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': randomBytes(16).toString('base64'),
    };
    const own = await answerTo('/api/meta', { ...opening, ...known });
    assert.equal(own, 200);
    for (const path of ['/', '/api/meta', '/api/collections'])
      for (const from of ['https://tuturuuu.com', 'null'])
        for (const headers of [opening, { ...opening, ...known }])
          assert.equal(
            await answerTo(path, { ...headers, origin: from }),
            403,
            `${path} from ${from}`
          );
    assert.equal(statSync(join(folder, 'data')).mode & 0o077, 0);
    const pid = pidIn(folder);
    assert.ok(isRunning(pid));
    await first.stop();
    assert.equal(isRunning(pid), false);
    assert.equal(existsSync(join(folder, 'data/lumen.pid')), false);

    const second = await start();
    const again = await second.ready;
    assert.equal(again.origin, session.origin);
    assert.notEqual(again.secret, session.secret);
    const { value } = await ask(again, `collections/${made.value.id}/records`);
    assert.deepEqual(
      value.records.map(({ data }: { data: object }) => data),
      [{ title: 'Buy rice' }]
    );
    // The log must not hold the way in.
    assert.doesNotMatch(
      readFileSync(join(folder, 'engine.log'), 'utf8'),
      /token=/
    );
    await second.stop();
    assert.equal(digest(), before);
  }
);

test('real engine: it goes when the app is killed', withReal, (t) =>
  killTheApp(t, REAL_ENGINE ?? '')
);

test(
  'real engine: it goes when its guardian is killed',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const folder = aFolder(t);
    const first = await anEngine(t, { folder, program });
    await first.ready;
    const left = pidIn(folder);
    process.kill(parentOf(left), 'SIGKILL');
    await first.gone;
    assert.ok(await until(() => !isRunning(left)));

    // Also while the engine is starting and has written no note yet.
    const early = aFolder(t);
    const second = await anEngine(t, {
      folder: early,
      program,
    });
    const started = () => {
      const { stdout } = spawnSync(
        '/bin/ps',
        ['-axww', '-o', 'pid=,ppid=,args='],
        { encoding: 'utf8' }
      );
      const port = readFileSync(join(early, 'port'), 'utf8');
      const line = stdout
        .split('\n')
        .find((one) => one.includes(`${program} start --port ${port} `));
      return line?.trim().split(/ +/).map(Number) ?? [0, 0];
    };
    assert.ok(await until(() => started()[0] !== 0));
    // The guardian tells the app the number right after that.
    await sleep(100);
    const [pid = 0, guardian = 0] = started();
    process.kill(guardian, 'SIGKILL');
    await second.gone;
    await second.ready.catch(() => {});
    assert.ok(await until(() => !isRunning(pid)));
  }
);

test(
  'real engine: one that outlived the app and its guardian goes at the next start',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const folder = aFolder(t);
    const { app, pid: left } = await anApp(folder, program);
    // An app that stands still can't notice that the guardian is gone.
    app.kill('SIGSTOP');
    process.kill(parentOf(left), 'SIGKILL');
    app.kill('SIGKILL');
    await once(app, 'exit');
    assert.ok(isRunning(left));
    const second = await anEngine(t, { folder, program });
    await second.ready;
    assert.equal(isRunning(left), false);
    assert.notEqual(pidIn(folder), left);
    await second.stop();
  }
);

test('the code of a lost database comes through', noWindows, async (t) => {
  for (const code of [DATABASE_MISSING, 1, 3]) {
    const engine = await anEngine(t, {
      folder: aFolder(t),
      program: aProgram(t, `process.exit(${code})`),
    });
    await assert.rejects(engine.ready);
    assert.equal(await engine.gone, code === DATABASE_MISSING ? code : 1);
  }
});

test(
  'real engine: without its database it refuses, and with it all is there',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const folder = aFolder(t);
    if (isOlder(program, '0.7.1'))
      return t.skip('This Lumen does not notice a lost database');

    const start = () => anEngine(t, { folder, program });
    const first = await start();
    const { value: made } = await ask(await first.ready, 'collections', {
      name: 'Made up',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
    assert.ok(made.id, JSON.stringify(made));
    await first.stop();

    const database = join(folder, 'data/lumen.db');
    renameSync(database, join(folder, 'elsewhere.db'));
    const lost = await start();
    await assert.rejects(lost.ready);
    assert.equal(await lost.gone, DATABASE_MISSING);
    // A new empty one would look as if nothing had ever been written.
    assert.equal(existsSync(database), false);

    renameSync(join(folder, 'elsewhere.db'), database);
    const again = await start();
    const { status, value } = await ask(
      await again.ready,
      `collections/${made.id}/records`
    );
    assert.equal(status, 200, JSON.stringify(value));
    await again.stop();
  }
);

test(
  'real engine: a damaged database stays as it is, and a whole one opens again',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const folder = aFolder(t);
    const start = () => anEngine(t, { folder, program });
    const first = await start();
    const { value: made } = await ask(await first.ready, 'collections', {
      name: 'Made up',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
    assert.ok(made.id, JSON.stringify(made));
    await first.stop();

    const database = join(folder, 'data/lumen.db');
    const whole = readFileSync(database);
    const damaged = Buffer.from(whole).fill('x', 0, 100);
    writeFileSync(database, damaged);
    const broken = await start();
    await assert.rejects(broken.ready);
    // Not the code of a lost one: the app says that the data is still there.
    assert.equal(await broken.gone, 1);
    assert.ok(readFileSync(database).equals(damaged));

    writeFileSync(database, whole);
    const again = await start();
    const { status, value } = await ask(
      await again.ready,
      `collections/${made.id}/records`
    );
    assert.equal(status, 200, JSON.stringify(value));
    await again.stop();
  }
);

test(
  'real engine: its data has the format that was reviewed',
  withReal,
  async (t) => {
    const folder = aFolder(t);
    const engine = await anEngine(t, { folder, program: REAL_ENGINE ?? '' });
    await engine.ready;
    await engine.stop();
    const db = new Database(join(folder, 'data/lumen.db'), { readonly: true });
    t.after(() => db.close());
    // An app with an older engine can't open a higher one. So a change needs a
    // review of the way there and back before this number follows it.
    assert.equal(db.pragma('user_version', { simple: true }), 23);
  }
);

test(
  'real engine: a signal opens no port for a debugger',
  withReal,
  async (t) => {
    const folder = aFolder(t);
    const program = REAL_ENGINE ?? '';
    const engine = await anEngine(t, { folder, program });
    await engine.ready;
    const pid = pidIn(folder);
    const parent = parentOf(pid);
    const ports = () =>
      spawnSync(
        '/usr/sbin/lsof',
        ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-Fn', '-p', `${pid},${parent}`],
        { encoding: 'utf8' }
      )
        .stdout.split('\n')
        .filter((line) => line.startsWith('n'));
    const own = `n127.0.0.1:${readFileSync(join(folder, 'port'), 'utf8')}`;
    assert.deepEqual(ports(), [own]);
    for (const target of [pid, parent]) {
      if (isRunning(target)) process.kill(target, 'SIGUSR1');
      await sleep(2_000);
      // Ending is fine. A second port is not.
      assert.deepEqual(
        ports().filter((port) => port !== own),
        []
      );
    }
    await engine.stop();
    assert.equal(isRunning(pid), false);
  }
);
