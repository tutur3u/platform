import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { type Session, startEngine } from '../src/main/lumen/engine.ts';
import { isUnused } from '../src/main/takeover/databases.ts';
import { REAL_ENGINE } from './lumen-help.ts';
import { aHome, aTakeover, pictureOf, valueIn } from './takeover-help.ts';

/**
 * The program of the separate Lumen, if it is another one. It has to start in
 * the way that this app starts its own.
 */
const OLD_ENGINE = process.env.LUMEN_OLD_ENGINE ?? REAL_ENGINE ?? '';
const withReal = {
  skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
  timeout: 300_000,
};

async function ask(
  { origin, secret }: Session,
  path: string,
  body?: object
): Promise<any> {
  const response = await fetch(`${origin}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-lumen-token': secret, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  assert.ok(response.ok, `${path}: ${response.status} ${text}`);
  return JSON.parse(text);
}

test('real engine: data of Lumen opens here, and there again', withReal, async (t) => {
  const home = aHome(t);
  const old = join(home, 'Library/Application Support/Lumen');
  /** Opens a folder, does something in it, and closes it again. */
  const use = async <T>(
    folder: string,
    program: string,
    work: (session: Session) => Promise<T>
  ): Promise<T> => {
    const engine = await startEngine({ folder, program, keychain: false });
    try {
      return await work(await engine.ready);
    } finally {
      await engine.stop();
    }
  };
  const recordsOf = (id: string) => async (session: Session) => {
    const answer = await ask(session, `collections/${id}/records`);
    return JSON.stringify(answer);
  };

  const id = await use(old, OLD_ENGINE, async (session) => {
    const made = await ask(session, 'collections', {
      name: 'Made up',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
    for (const title of ['Buy rice', 'Gọi cho Mai', 'Tide table'])
      await ask(session, `collections/${made.id}/records`, { data: { title } });
    return made.id as string;
  });
  const before = pictureOf(join(old, 'data'));

  const { takeover, run, folder } = aTakeover(home);
  // This app's Lumen was opened once, and nothing was put into it.
  await use(folder, REAL_ENGINE ?? '', async () => {});
  assert.equal(isUnused(join(folder, 'data/lumen.db')), true);

  // A disk that is full leaves everything as it was.
  const full = aTakeover(home, { free: 0 });
  assert.equal(await full.run(), 'full');
  assert.deepEqual(pictureOf(join(old, 'data')), before);

  assert.equal(await run(), null);
  const here = await use(folder, REAL_ENGINE ?? '', recordsOf(id));
  assert.match(here, /Gọi cho Mai/);
  assert.match(takeover.opened()?.detail ?? '', /records \d+/);
  const paused = "SELECT value FROM meta WHERE key = 'setting.mind.running'";
  assert.equal(valueIn(join(folder, 'data'), paused), 'false');
  assert.deepEqual(pictureOf(join(old, 'data')), before);

  // The way back: what is new here is not there, and the rest is.
  await use(folder, REAL_ENGINE ?? '', (session) =>
    ask(session, `collections/${id}/records`, { data: { title: 'Only here' } })
  );
  const there = await use(old, OLD_ENGINE, recordsOf(id));
  assert.equal(there, here);
});
