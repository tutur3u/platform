import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { Original } from '../src/chat-files/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function setup() {
  const { home, cleanup: remove } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(remove, app.close);
  const drop = (name: string, bytes: string | Uint8Array) => dispatch(app.routes, new Request('http://localhost/api/mind/files', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, data: Buffer.from(bytes as string).toString('base64') }),
  })) as Promise<{ cut: boolean; record: { id: string } }>;
  const original = async (record: string) => (await dispatch(app.routes, new Request(`http://localhost/api/chat-files/record/${record}`)) as { original: Original | null }).original;
  const bytes = async (id: string) => (await dispatch(app.routes, new Request(`http://localhost/api/data/raw/${id}/download`)) as Response).text();
  return { app, drop, original, bytes };
}

test('a file dropped into Library keeps its original, whole, also when its text was cut', async () => {
  const { app, drop, original, bytes } = setup();
  const csv = `city,amount\n${'Huế,1200\n'.repeat(4_000)}`;
  const { record, cut } = await drop('orders.csv', csv);
  expect(cut).toBe(true);
  expect(app.store.getRecord(record.id)).toMatchObject({ collectionId: 'mind-library', data: { title: 'orders', path: 'orders.csv' } });
  const kept = (await original(record.id))!;
  expect(kept).toMatchObject({ name: 'orders.csv', kind: 'text', bytes: Buffer.byteLength(csv) });
  expect(await bytes(kept.id)).toBe(csv);
  // The same file again leads to the record that is there.
  expect((await drop('orders.csv', csv)).record.id).toBe(record.id);
});

test('a kind that Lumen does not take is refused, and nothing of it stays', async () => {
  const { app, drop } = setup();
  await expect(drop('tool.exe', 'MZ')).rejects.toMatchObject({ code: 'data_file_format' });
  // The name of a recording, and nothing in it that can be played.
  await expect(drop('song.mp3', 'no sound')).rejects.toMatchObject({ code: 'data_media_needs_setup' });
  expect(app.db.query('SELECT count(*) AS n FROM raw_inputs').get()).toEqual({ n: 0 });
});

test('a record from a folder gets a copy of its file, and one from before gets its original only from the same file', async () => {
  const { app, original, bytes } = setup();
  const { home: spare, cleanup: remove } = temporaryHome();
  cleanup.push(remove);
  const root = join(realpathSync(spare), 'Folder');
  mkdirSync(root); writeFileSync(join(root, 'orders.csv'), 'city,amount\nHuế,1200\n');
  await app.mind.sources.connect([root]);
  await app.mind.sources.scan(new AbortController().signal, () => {});
  const { id } = app.db.query("SELECT record_id AS id FROM mind_files WHERE path = 'orders.csv'").get() as { id: string };
  const before = app.store.getRecord(id);
  const post = (path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost/api/records/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })) as Promise<{ original: Original }>;
  expect(await original(id)).toBeNull();
  await post(`${id}/file/keep`);
  rmSync(join(root, 'orders.csv'));
  expect(await bytes((await original(id))!.id)).toBe('city,amount\nHuế,1200\n');
  // The record itself is the same, and nobody seems to have edited it.
  expect(app.store.getRecord(id).data).toEqual(before.data);
  expect(app.db.query("SELECT count(*) AS n FROM record_versions WHERE record_id = ? AND actor != 'import'").get(id)).toEqual({ n: 0 });
  // Once is enough.
  expect((await post(`${id}/file/original`, { name: 'orders.csv', data: Buffer.from('city,amount\nHuế,1200\n').toString('base64') })).original.id).toBe((await original(id))!.id);

  const { record: old } = await app.mind.sources.file('list.csv', Buffer.from('a,b\nx,y\n'));
  const give = (name: string, text: string) => post(`${old.id}/file/original`, { name, data: Buffer.from(text).toString('base64') });
  await expect(post(`${old.id}/file/keep`)).rejects.toMatchObject({ code: 'not_found' });
  await expect(give('list.csv', 'a,b\nx,y\nz,z\n')).rejects.toMatchObject({ code: 'file_other' });
  await expect(give('list.txt', 'a,b\nx,y\n')).rejects.toMatchObject({ code: 'file_other' });
  expect(await original(old.id)).toBeNull();
  expect((await give('renamed.csv', 'a,b\nx,y\n')).original).toMatchObject({ record: old.id, name: 'renamed.csv', kind: 'text' });
});

test('a file in a dropped folder is read without its original, and one that was not sent is only noted', async () => {
  const { app, original } = setup();
  const send = (body: unknown) => dispatch(app.routes, new Request('http://localhost/api/mind/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })) as Promise<{ record: { id: string } }>;
  const { record } = await send({ name: 'orders.csv', folder: 'Shop/Sales/orders.csv', data: Buffer.from('city,amount\nHuế,1200\n').toString('base64') });
  expect(await original(record.id)).toBeNull();
  await expect(send({ name: 'passwords.txt', folder: 'Shop/passwords.txt', data: Buffer.from('words').toString('base64') })).rejects.toMatchObject({ code: 'mind_secret' });
  await expect(send({ name: 'film.mp4', size: 5_000 })).rejects.toMatchObject({ code: 'data_media_needs_setup' });
  expect(app.db.query('SELECT count(*) AS n FROM raw_inputs').get()).toEqual({ n: 0 });
});
