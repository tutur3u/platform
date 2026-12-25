import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { openApp } from '../src/app';
import { largeFolder, written } from '../src/mind/large-folders';
import type { Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const data = temporaryHome();
const files = temporaryHome();
const root = realpathSync(files.home);
let app: ReturnType<typeof openApp>;
interface Connected { sources: Source[]; added: string[]; already: number; refused: { name: string; reason: string }[]; whole: { path: string }[] }
const connect = (...paths: string[]) => dispatch(app.routes, new Request('http://localhost/api/mind/sources', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths }),
})) as Promise<Connected>;
/** The places that became new sources, below the folder of this test. */
const added = async (...paths: string[]) => {
  const reply = await connect(...paths);
  return reply.sources.filter(({ id }) => reply.added.includes(id)).map(({ path }) => path.slice(root.length + 1)).sort();
};
const folder = (name: string) => { mkdirSync(join(root, name), { recursive: true }); writeFileSync(join(root, name, 'one.md'), 'One.'); return join(root, name); };

beforeAll(() => {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  app.mind.configure({ running: false });
});
afterAll(() => { app.close(); data.cleanup(); files.cleanup(); });

test('a path is taken with single quotes, with double quotes and without any', async () => {
  expect(await added(folder('Harbour notes'))).toEqual(['Harbour notes']);
  expect(await added(`'${folder('Lake notes')}'`)).toEqual(['Lake notes']);
  expect(await added(`"${folder('Mill notes')}"`)).toEqual(['Mill notes']);
  // It is the same folder, however it was pasted.
  expect(await connect(`'${join(root, 'Harbour notes')}'`)).toMatchObject({ added: [], already: 1, refused: [] });
});

test('quotes that belong to the name stay', async () => {
  expect(await added(folder("Ann's notes"))).toEqual(["Ann's notes"]);
  expect(await added(`'${folder("Tom's notes")}'`)).toEqual(["Tom's notes"]);
  expect(await added(folder("'Old'"))).toEqual(["'Old'"]);
  expect(await added(`'${folder("'New'")}'`)).toEqual(["'New'"]);
  expect(await added(`"${folder("Kim's 'last' notes'")}"`)).toEqual(["Kim's 'last' notes'"]);
});

test.if(process.platform !== 'win32')("a ' that was written for a terminal is read, and a folder that is really called so comes first", async () => {
  folder("Eve's notes");
  const pasted = `'${join(root, "Eve'\\''s notes")}'`;
  expect(await added(pasted)).toEqual(["Eve's notes"]);
  folder("Eve'\\''s notes");
  expect(await added(pasted)).toEqual(["Eve'\\''s notes"]);
  // In double quotes and without any it is only a name.
  await expect(connect(join(root, "Tom'\\''s notes"))).rejects.toMatchObject({ code: 'mind_missing' });
  await expect(connect(`"${join(root, "Tom'\\''s notes")}"`)).rejects.toMatchObject({ code: 'mind_missing' });
});

test('one quote alone, two different ones and nothing between them are refused as before', async () => {
  const path = folder('Bay notes');
  for (const line of [`'${path}`, `${path}'`, `'${path}"`, `"${path}'`, "''", '""', "'", '"', "'Bay notes'"]) {
    await expect(connect(line)).rejects.toMatchObject({ code: 'mind_missing' });
  }
  expect(await connect(`'${path}'`, `'${join(root, 'Gone notes')}'`)).toMatchObject({ refused: [{ name: 'Gone notes', reason: 'mind_missing' }] });
});

test('quotes are no way around a folder that is refused or asked about', async () => {
  for (const line of [`'${homedir()}'`, `"${homedir()}"`, "'~'", '"~/"']) await expect(connect(line)).rejects.toMatchObject({ code: 'mind_folder_wide' });
  await expect(connect(`'${data.home}'`)).rejects.toMatchObject({ code: 'mind_folder_own' });
  const documents = join(homedir(), 'Documents');
  for (const line of [`'${documents}'`, `"${documents}"`, "'~/Documents'"]) expect(await largeFolder(line)).toEqual({ name: 'Documents', path: documents });
  expect(basename(written("'~/Plans'"))).toBe('Plans');
  expect(written("'~/Plans'")).toBe(join(homedir(), 'Plans'));
});
