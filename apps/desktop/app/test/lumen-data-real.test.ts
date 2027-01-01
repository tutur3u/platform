import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import test from 'node:test';
import { openedProject } from '../src/main/ai-models/project.ts';
import { startEngine } from '../src/main/lumen/engine.ts';
import { createLumenData } from '../src/main/lumen-data/table.ts';
import type { Question } from '../src/main/lumen-data/work.ts';
import { aFolder, REAL_ENGINE } from './lumen-help.ts';

const withReal = {
  skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
  timeout: 240_000,
};
const NOTE = 'Rye bread needs a day.';
/** Says that it is a PDF and isn't one, so no text can be read from it. */
const DAMAGED = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2, 3, 0xff, 0xfe]);

test('real engine: whole copies of one project', withReal, async (t) => {
  const own = aFolder(t);
  const engine = await startEngine({
    folder: own,
    program: REAL_ENGINE ?? '',
    keychain: false,
    offline: true,
  });
  t.after(() => engine.stop());
  const session = await engine.ready;
  const project = await openedProject(session);
  const add = async (path: string, body: object) => {
    const answer = await fetch(session.origin + path, {
      method: 'POST',
      headers: {
        'x-lumen-token': session.secret,
        'x-lumen-project': project,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    assert.equal(answer.status, 200, path);
    return (await answer.json()) as any;
  };
  const { id: collectionId } = await add('/api/collections', {
    name: 'Breads',
    fields: [{ key: 'title', label: 'Title', type: 'text' }],
  });
  await add(`/api/collections/${collectionId}/records`, {
    data: { title: 'Rye' },
  });
  const file = async (name: string, bytes: Buffer) => {
    const { input } = await add('/api/data/raw', {
      ...{ collectionId, source: 'file', name, prepare: false },
      value: bytes.toString('base64'),
    });
    return input as { id: string; hash: string };
  };
  const note = await file('note.txt', Buffer.from(NOTE));
  const damaged = await file('damaged.pdf', DAMAGED);

  const chosen = aFolder(t);
  const questions: Question[] = [];
  let path = '';
  const isHere = () => true;
  const table = createLumenData({
    engine: () => session,
    isOpen: isHere,
    start: async () => true,
    turn: () => isHere,
    project: async () => project,
    maySend: async () => true,
    ask: async (question) => {
      questions.push(question);
      return true;
    },
    choose: async () => path,
    open: async () => [],
    tell: async () => {},
    folder: chosen,
    free: async () => 1e12,
    language: 'en',
  });
  const run = async (name: string) =>
    assert.deepEqual(
      await table.run(`lumenData.${name}`, {}, isHere, {
        isCurrent: isHere,
        project: null,
      }),
      { ok: true, value: { value: null } },
      name
    );
  const isPrivate = (one: string) =>
    assert.equal(statSync(one).mode & 0o777, 0o600);

  path = join(chosen, 'Records.json');
  await run('export');
  isPrivate(path);
  const { format, version, collections } = JSON.parse(
    readFileSync(path, 'utf8')
  );
  assert.deepEqual([format, version], ['lumen-export', 1]);
  const breads = collections.find((one: any) => one.id === collectionId);
  assert.deepEqual(breads.records, [{ title: 'Rye' }]);

  path = join(chosen, 'All.tar');
  await run('exportAll');
  isPrivate(path);
  const tar = (...given: string[]) => {
    const { status, stdout } = spawnSync('tar', given);
    assert.equal(status, 0);
    return stdout as Buffer;
  };
  const names = tar('-tf', path).toString().trim().split('\n');
  assert.deepEqual(names.slice(0, 3), [
    'processed.json',
    'raw-inputs.json',
    'facts.json',
  ]);
  assert.deepEqual(
    names.slice(3).sort(),
    [
      `extracted/${note.id}.txt`,
      `raw/${note.hash}`,
      `raw/${damaged.hash}`,
    ].sort()
  );
  const inside = (name: string) => tar('-xOf', path, name);
  assert.equal(inside(`extracted/${note.id}.txt`).toString(), NOTE);
  assert.deepEqual(inside(`raw/${note.hash}`), Buffer.from(NOTE));
  assert.deepEqual(inside(`raw/${damaged.hash}`), DAMAGED);
  // Nothing half written lies beside them.
  assert.deepEqual(readdirSync(chosen).sort(), ['All.tar', 'Records.json']);

  const backups = () =>
    readdirSync(own, { recursive: true, encoding: 'utf8' })
      .filter((one) => one.split(sep).at(-2) === 'backups')
      .map((one) => join(own, one))
      .filter((one) => statSync(one).isFile())
      .sort();
  assert.deepEqual(backups(), []);
  let before: string[] = [];
  for (let count = 1; count <= 6; count += 1) {
    await run('backup');
    const now = backups();
    assert.equal(now.length, Math.min(count, 5));
    now.forEach(isPrivate);
    const detail = questions.at(-1)?.detail ?? '';
    assert.equal(/is permanently deleted/.test(detail), count === 6);
    // Only the oldest one goes, and only for the sixth.
    assert.deepEqual(
      before.filter((one) => !now.includes(one)),
      count === 6 ? [before[0]] : []
    );
    before = now;
  }
});
