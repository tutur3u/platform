import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { Reading, UnreadSource } from '../src/mind/import-many';
import { lines, TOGETHER, TOGETHER_SCRIPT } from '../src/mind/picker';
import type { Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { unreadText } from '../src/ui/routes/explorer/unread-files';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

const data = temporaryHome();
const files = temporaryHome();
const root = realpathSync(files.home);
let app: ReturnType<typeof openApp>;
let chosen: string[] | null = null;
const asked: string[] = [];
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const put = (path: string, text: string | Buffer) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
interface Picked { sources: Source[]; added: string[]; refused: { name: string; reason: string }[]; already: number; cancelled: boolean }
const pick = () => call<Picked>('POST', '/api/mind/sources/pick', { kind: 'any', prompt: 'Choose' });

beforeAll(() => {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', picker: async (kind) => { asked.push(kind); return chosen; } });
  app.mind.configure({ running: false });
});
afterAll(() => { app.close(); data.cleanup(); files.cleanup(); });

test('several folders and zips are connected together, and one that cannot be is named with its reason', async () => {
  put('Harbour/plan.md', 'The harbour opens in spring.');
  put('Harbour/photo.png', 'x');
  put('Library/Minutes/one.md', 'Shelves.');
  put('Library/old.ppt', 'x');
  put('Library/broken.docx', 'not a document');
  put('Letters.zip', zip({ 'letter.md': 'A letter.', 'song.mp3': 'x' }));
  put('Broken.zip', 'not a zip');
  chosen = null;
  expect(await pick()).toMatchObject({ cancelled: true, added: [], refused: [] });
  chosen = ['Harbour', 'Library', 'Letters.zip', 'Broken.zip', 'Gone'].map((name) => join(root, name));
  const first = await pick();
  expect(asked).toEqual(['any', 'any']);
  expect(first.added).toHaveLength(3);
  expect(first.sources.map(({ name }) => name).sort()).toEqual(['Harbour', 'Letters.zip', 'Library']);
  expect(first).toMatchObject({ already: 0, refused: [{ name: 'Broken.zip', reason: 'data_file_invalid' }, { name: 'Gone', reason: 'mind_missing' }] });
  chosen = [join(root, 'Harbour'), join(root, 'Library')];
  expect(await pick()).toMatchObject({ already: 2, added: [], refused: [] });
  // One alone is refused as before.
  await expect(call('POST', '/api/mind/sources', { paths: [join(root, 'Gone')] })).rejects.toMatchObject({ code: 'mind_missing' });
});

test('one list names every file that could not be read, with its folder and reason', async () => {
  expect((await call<Reading>('GET', '/api/mind/reading')).sources.map(({ state }) => state)).toEqual(['waiting', 'waiting', 'waiting']);
  await scan();
  const reading = await call<Reading>('GET', '/api/mind/reading');
  expect(reading.unread).toBe(4);
  expect(reading.sources.map(({ state, files, left }) => [state, files, left])).toEqual([['idle', 2, 0], ['idle', 3, 0], ['idle', 2, 0]]);
  // Added by hand, where each file has a folder of its own that no person knows.
  await expect(app.mind.sources.file('scan.docx', Buffer.from('not a document'))).rejects.toMatchObject({ code: 'data_file_invalid' });
  // Its record was deleted by the person, so nobody misses it.
  app.store.deleteRecord(app.mind.sources.files(app.mind.sources.list().find(({ name }) => name === 'Harbour')!.id, 'done')[0]!.recordId!);
  put('Harbour/plan.md', 'The harbour opens in summer instead.');
  await scan();
  const { sources } = await call<{ sources: UnreadSource[] }>('GET', '/api/mind/unread');
  expect(Object.fromEntries(sources.map(({ name, files }) => [name, files.map(({ path, reason }) => [path, reason])]))).toEqual({
    'Harbour': [['photo.png', 'data_media_needs_setup']],
    'Library': [['broken.docx', 'data_file_invalid'], ['old.ppt', 'data_file_old']],
    'Letters.zip': [['song.mp3', 'data_media_needs_setup']],
    'Added files': [['scan.docx', 'data_file_invalid']],
  });
  expect((await call<Reading>('GET', '/api/mind/reading')).unread).toBe(5);
});

// Windows itself takes a space at the end of a name away.
test.skipIf(process.platform === 'win32')('of two folders whose names differ only by a space at the end, the one that was given is connected', async () => {
  put('Quay/wrong.md', 'Nobody chose this.');
  put('Quay /right.md', 'This one was chosen.');
  put('Pier.zip', zip({ 'wrong.md': 'Nobody chose this.' }));
  put('Pier.zip /right.md', 'This one was chosen.');
  const paths = [join(root, 'Quay '), join(root, 'Pier.zip ')];
  const dropped = await call<Picked>('POST', '/api/mind/sources', { paths });
  expect(dropped.added).toHaveLength(2);
  expect(dropped.sources.filter(({ id }) => dropped.added.includes(id)).map(({ kind, path }) => [kind, path]).sort()).toEqual([['folder', paths[1]!], ['folder', paths[0]!]]);
  // The same from the window for choosing: both are there already, so the neighbours were not taken instead.
  chosen = lines(`${paths[0]}/\n${paths[1]}/\n\n`);
  expect(chosen).toEqual(paths.map((path) => `${path}/`));
  expect(await pick()).toMatchObject({ already: 2, added: [], refused: [] });
});

test('the copied list is a table with one line for each file', () => {
  const words = { head: ['Folder', 'File', 'Reason'], why: (reason: string) => `why ${reason}`, over: (n: number) => `over ${n}` };
  const base = { id: 'a', name: 'Notes', path: '/x/Notes', kind: 'folder' as const, error: null, over: 0, files: [] };
  expect(unreadText([
    { ...base, over: 7, files: [{ path: 'a\tb\nc.md', state: 'failed', reason: 'r' }] },
    { ...base, kind: 'zip', name: 'old.zip', error: 'mind_missing' },
  ], words)).toBe('Folder\tFile\tReason\n/x/Notes\ta b c.md\twhy r\n/x/Notes\t\tover 7\nold.zip\t\twhy mind_missing');
});

test.skipIf(!TOGETHER)('the window for folders and zips can be made, without opening it', async () => {
  const child = Bun.spawn(['/usr/bin/osascript', '-l', 'JavaScript', '-', 'Choose "these"', 'Add'], {
    stdin: new Blob([TOGETHER_SCRIPT.replace('panel.runModal == 1', "panel.canChooseDirectories && panel.canChooseFiles && panel.allowsMultipleSelection && ObjC.unwrap(panel.message) === 'Choose \"these\"' && !chosen.push('ready') === false && false")]), stdout: 'pipe', stderr: 'pipe',
  });
  expect([await new Response(child.stdout).text(), await new Response(child.stderr).text(), await child.exited]).toEqual(['["ready"]\n', '', 0]);
}, 30_000);
