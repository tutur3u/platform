// The engine of an installed app, started alone and in the same way as its app
// starts it: the same signed program, folder and keychain. For a version whose
// app opens no chat, so that its engine can still keep something for the next.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { call } from './lumen-use.mjs';
import { NOT_TESTED, Stop } from '../desktop-canary/signed-use/words.mjs';

/**
 * The public app of this version was built for another engine than it has, so it
 * ends its engine at once. No other version may go without its chat.
 */
export const WITHOUT_CHAT = '1.1.26123103';

/** How a key gets into the older version, by what its chat says, or an error. */
export function wayOf(version, state) {
  if (state === 'ready') return 'through the running app';
  if (state === 'failed' && version === WITHOUT_CHAT)
    return 'with the signed engine of the older app alone, because its app opens no chat';
  throw new Stop(NOT_TESTED, 'The older version opens no chat');
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function answering(data, pid) {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    try {
      const read = (file) => readFileSync(join(data, file), 'utf8');
      const note = JSON.parse(read('lumen.pid'));
      if (note.pid === pid) {
        const origin = `http://127.0.0.1:${note.port}`;
        const session = { origin, secret: read('session-token').trim(), pid };
        if ((await call(session, 'GET', 'meta')).status === 200) return session;
      }
    } catch {
      // It is still starting.
    }
    await sleep(200);
  }
  throw new Stop(NOT_TESTED, 'The older engine does not answer');
}

/** Ends the engine in any case, and before the next app starts. */
export async function withOwnEngine({ program, folder, home }, action) {
  const data = join(folder, 'data');
  const log = join(folder, 'engine.log');
  for (const path of [data, join(folder, 'tmp')])
    mkdirSync(path, { recursive: true, mode: 0o700 });
  // The guardian takes only a new and empty file here.
  rmSync(log, { force: true });
  writeFileSync(log, '', { flag: 'wx', mode: 0o600 });
  const guardian = spawn(
    program,
    ['desktop-guardian', String(await freePort()), 'keychain', log],
    {
      cwd: '/',
      detached: true,
      env: {
        HOME: home,
        LUMEN_HOME: data,
        LUMEN_OFFLINE: '0',
        TMPDIR: join(folder, 'tmp'),
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    }
  );
  guardian.stdin.on('error', () => {});
  const gone = new Promise((resolve) => {
    const end = () => resolve(null);
    guardian.once('error', end).once('exit', end);
  });
  let pid;
  const named = new Promise((resolve) => {
    let line = '';
    guardian.stdout.on('data', (part) => {
      line += part;
      if (line.includes('\n')) resolve(Number(line.split('\n')[0]));
    });
  });
  const isLate = (ms) => sleep(ms, 'late', { ref: false });
  /** The end of this pipe tells the guardian to end the engine. */
  const stop = async () => {
    guardian.stdin.end();
    if ((await Promise.race([gone, isLate(10_000)])) !== 'late') return true;
    for (const one of [pid, guardian.pid])
      try {
        if (Number.isSafeInteger(one)) process.kill(-one, 'SIGKILL');
      } catch {
        // It is gone already.
      }
    return false;
  };
  let result;
  try {
    pid = await Promise.race([named, gone, isLate(30_000)]);
    if (!Number.isSafeInteger(pid) || pid < 2)
      throw new Stop(NOT_TESTED, 'The older engine did not start');
    result = await action(await answering(data, pid));
  } catch (error) {
    await stop();
    throw error;
  }
  if (!(await stop()))
    throw new Stop(NOT_TESTED, 'The older engine did not end');
  return result;
}
