import { afterEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import type { Lens } from '../src/data/history-types';
import { unnamedFiles } from '../src/data/named-files';
import { RawStore } from '../src/data/raw-store';
import { dispatch } from '../src/server/router';
import { readBlock } from '../src/ui/lib/entry/block';
import { memoryKeychain, temporaryHome } from './helpers';

const open: (() => void)[] = [];
afterEach(() => { for (const close of open.splice(0)) close(); });

function start() {
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  open.push(() => { app.close(); cleanup(); });
  const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as T;
  const add = async (name: string) => (await call<{ input: { id: string; hash: string } }>('POST', '/api/data/raw',
    { collectionId: 'default-notes', source: 'file', name, value: Buffer.from(`Invented ${name}`).toString('base64') })).input;
  const note = async (title: string, body: string) => (await call<{ id: string }>('POST', '/api/collections/default-notes/records', { data: { title, body } })).id;
  const plan = (id: string) => call<ErasePlan>('GET', `/api/records/${id}/erase`);
  const erase = async (id: string) => call('POST', `/api/records/${id}/erase`, { token: (await plan(id)).token, confirm: true });
  return { app, home, call, add, note, plan, erase };
}

test('a file put into the text goes with the record, also one replaced since, unless another record shows it', async () => {
  const lumen = start();
  const block = (id: string) => `Before\n\n\`\`\`file\nname: plan.txt\nid: ${id}\n\`\`\`\n`;
  const [first, second, both] = [await lumen.add('first.txt'), await lumen.add('second.txt'), await lumen.add('both.txt')];
  const id = await lumen.note('Holiday', block(first.id));
  await lumen.call('PUT', `/api/records/${id}`, { data: { title: 'Holiday', body: `${block(second.id)}${block(both.id)}` } });
  const other = await lumen.note('Packing', block(both.id));
  const stored = () => [first, second, both].map(({ hash }) => existsSync(join(lumen.home, 'raw', hash)));
  expect((await lumen.plan(id)).originals.map(({ title, shared }) => [title, shared])).toEqual([['first.txt', false], ['second.txt', false], ['both.txt', true]]);
  expect(stored()).toEqual([true, true, true]);
  await lumen.erase(id);
  expect(stored()).toEqual([false, false, true]);
  await lumen.erase(other);
  expect(stored()).toEqual([false, false, false]);
});

test('a file goes with the record however its block is written', async () => {
  const lumen = start();
  const ways = ['id: ?', 'id\uFF1A ?', 'id:\t?', 'id\uFF1A\t?', 'id :  ?', 'id:\u3000?', '\tid: ?'];
  const uploads = await Promise.all(ways.map((_, index) => lumen.add(`${index}.txt`)));
  const blocks = ways.map((way, index) => `\`\`\`file\nname: ${index}.txt\n${way.replace('?', uploads[index]!.id)}\n\`\`\``);
  // Each of them is shown as a file, so each has to go.
  expect(blocks.map((raw) => { const block = readBlock(raw); return block?.kind === 'file' && block.id; })).toEqual(uploads.map(({ id }) => id));
  const id = await lumen.note('Holiday', blocks.join('\n\n'));
  const stored = () => uploads.filter(({ hash }) => existsSync(join(lumen.home, 'raw', hash))).length;
  expect(stored()).toBe(ways.length);
  await lumen.erase(id);
  expect(stored()).toBe(0);
});

test('a file stays while a review that is still open uses it, and goes once nothing does', async () => {
  const lumen = start();
  const raw = new RawStore(lumen.home, lumen.app.store);
  const block = (id: string) => `\`\`\`file\nname: plan.txt\nid: ${id}\n\`\`\``;
  const [waits, answered, proposed, refused, own, letter] = await Promise.all(['waits', 'answered', 'proposed', 'refused', 'own', 'letter'].map((name) => lumen.add(`${name}.txt`)));
  const id = await lumen.note('Holiday', [waits, answered, proposed, refused, own].map((file) => block(file!.id)).join('\n\n'));
  const other = await lumen.note('Packing', 'Bags');
  const propose = (rawId: string, recordId: string | null, body: string) => raw.propose({ rawId, recordId, data: { title: 'Invented', body }, fields: {},
    lens: {} as Lens, score: 1, model: null, baseVersion: null }).id;
  // One file waits for its own answer, one had it, and two are only in texts proposed for another record.
  const waiting = [propose(waits!.id, null, 'Not accepted yet'), propose(letter!.id, other, block(proposed!.id))];
  raw.finish(propose(answered!.id, null, 'Not wanted'), 'discarded', null);
  raw.finish(propose(letter!.id, null, block(refused!.id)), 'discarded', null);
  // A text proposed for the record itself goes with it.
  propose(letter!.id, id, block(own!.id));
  const shared = Object.fromEntries((await lumen.plan(id)).originals.map((item) => [item.title, item.shared]));
  expect(shared).toEqual({ 'waits.txt': true, 'answered.txt': false, 'proposed.txt': true, 'refused.txt': false, 'own.txt': false, 'letter.txt': true });
  await lumen.erase(id);
  const stored = () => [waits, answered, proposed, refused, own, letter].map((file) => existsSync(join(lumen.home, 'raw', file!.hash)));
  expect(stored()).toEqual([true, false, true, false, false, true]);
  expect(waiting.map((review) => raw.review(review).state)).toEqual(['review', 'review']);
});

for (const cleared of [false, true]) {
  test(`an older draft goes with the record made from the same file${cleared ? ', also once the version that names the file is cleared' : ''}`, async () => {
    const { app, home, call, erase } = start();
    const word = 'zebrafinch';
    const { input } = await call<{ input: { id: string; hash: string } }>('POST', '/api/data/raw',
      { collectionId: 'default-notes', source: 'file', name: 'letter.txt', value: Buffer.from(`Invented letter about a ${word}`).toString('base64') });
    const draft = () => call<{ id: string }>('POST', `/api/data/raw/${input.id}/process`, { provider: 'sample' });
    await draft();
    const { id } = await call<{ id: string }>('POST', `/api/data/reviews/${(await draft()).id}/accept`, {});
    if (cleared) app.db.query('UPDATE record_versions SET raw_id = NULL WHERE record_id = ?').run(id);
    const holds = () => ['raw_inputs', 'raw_extracts', 'raw_reviews', 'record_versions', 'records'].filter((table) =>
      JSON.stringify(app.db.query(`SELECT * FROM ${table}`).all()).match(new RegExp(`${word}|letter.txt`)));
    expect(app.db.query("SELECT count(*) AS n FROM raw_reviews WHERE state = 'review' AND record_id IS NULL").get()).toEqual({ n: 1 });
    expect(holds()).toContain('raw_reviews');
    await erase(id);
    expect(holds()).toEqual([]);
    expect(existsSync(join(home, 'raw', input.hash))).toBe(false);
  });
}

test('the texts are read once, however many files are looked for', () => {
  const ids = Array.from({ length: 40 }, () => crypto.randomUUID());
  let read = 0;
  function* texts() {
    for (const data of ['No file', `id: ${ids[3]}`, `0${ids[7]}`, 'odd-name']) { read += 1; yield { data }; }
  }
  expect([...unnamedFiles([...ids, 'odd-name', 'other'], texts)]).toEqual([...ids.filter((_, at) => at !== 3 && at !== 7), 'other']);
  expect(read).toBe(4);
  expect(unnamedFiles([], texts).size).toBe(0);
  expect(read).toBe(4);
});
