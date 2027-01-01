import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, type PathLike, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { openApp } from '../src/app';
import type { FoundFile } from '../src/mind/files';
import type { Picker } from '../src/mind/picker';
import { sampleAssets } from '../src/samples/assets';
import { Samples } from '../src/samples/catalog';
import { folderName, type Marker, savePacks, showSaved } from '../src/samples/save';
import type { SampleSaved } from '../src/samples/types';
import { dispatch } from '../src/server/router';
import { windowsFolder } from '../src/system-programs';
import { memoryKeychain, temporaryHome } from './helpers';
import { carries, GARDEN, samplePackOf } from './sample-pack';

const folders: string[] = [];
const place = () => { const path = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-save-'))); folders.push(path); return path; };
afterEach(() => { for (const path of folders.splice(0)) { chmodSync(path, 0o755); rmSync(path, { recursive: true, force: true }); } });

const file = (path: string, text: string, change: Partial<FoundFile> = {}): FoundFile => ({ path, size: Buffer.byteLength(text), mtime: Date.UTC(2026, 9, 5, 3), read: async () => Buffer.from(text), ...change });
const save = (chosen: string, files: FoundFile[], own = join(tmpdir(), 'lumen-own-data'), move?: typeof rename, mark?: Marker) => savePacks({ chosen, name: 'Garden', unfinished: 'Garden (not finished)', packs: [{ name: 'Garden', files }], own, move, mark });
const all = (root: string) => readdirSync(root, { recursive: true }).map(String).sort();
const code = (value: string) => Object.assign(new Error(value), { code: value });

test('files arrive as they are, in a new folder each time, and nothing that was there changes', async () => {
  const root = place();
  mkdirSync(join(root, 'Garden'));
  writeFileSync(join(root, 'Garden', 'mine.txt'), 'mine');
  writeFileSync(join(root, 'Garden 2'), 'a file with that name');
  const files = [file('README.txt', 'read'), file('Sổ tay/Đơn & giá.csv', 'a,b')];
  expect((await save(root, files)).path).toBe(join(root, 'Garden 3'));
  expect((await save(root, files)).path).toBe(join(root, 'Garden 4'));
  expect(all(root).map((name) => name.normalize('NFC'))).toEqual(['Garden', 'Garden 2', 'Garden 3', 'Garden 3/README.txt', 'Garden 3/Sổ tay', 'Garden 3/Sổ tay/Đơn & giá.csv', 'Garden 4', 'Garden 4/README.txt', 'Garden 4/Sổ tay', 'Garden 4/Sổ tay/Đơn & giá.csv', 'Garden/mine.txt'].sort());
  expect(readFileSync(join(root, 'Garden', 'mine.txt'), 'utf8')).toBe('mine');
  expect(readFileSync(join(root, 'Garden 2'), 'utf8')).toBe('a file with that name');
  expect(lstatSync(join(root, 'Garden 3/README.txt')).mtimeMs).toBe(Date.UTC(2026, 9, 5, 3));
  // Not a program, whatever the file is called.
  expect(lstatSync(join(root, 'Garden 3/README.txt')).mode & 0o111).toBe(0);
});

test('a path that leads out of the folder is refused, and nothing is left', async () => {
  const root = place();
  for (const path of ['../out.txt', '/tmp/out.txt', 'a/../../out.txt', 'a\\..\\out.txt', 'C:/out.txt', '~/out.txt', 'a//b.txt', './a.txt', 'a\0.txt', '']) {
    await expect(save(root, [file('first.txt', 'x'), file(path, 'x')])).rejects.toThrow('sample_missing');
    expect(all(root)).toEqual([]);
  }
});

test('a link put in the way is not followed', async () => {
  const [root, elsewhere, aside] = [place(), place(), place()];
  const folder = join(root, 'Garden (not finished)');
  // Moved and not deleted, because some drives give the number of a deleted folder to the next thing that is made.
  const swap = file('notes/b.txt', 'y', { read: async () => { renameSync(join(folder, 'notes'), join(aside, 'notes')); symlinkSync(elsewhere, join(folder, 'notes')); return Buffer.from('y'); } });
  await expect(save(root, [file('notes/a.txt', 'x'), swap])).rejects.toThrow('sample_save_failed');
  expect(all(elsewhere)).toEqual([]);
  // The link is not from here, so it stays.
  expect(all(root)).toEqual(['Garden (not finished)', 'Garden (not finished)/notes']);
  rmSync(folder, { recursive: true });
  // A link in the place of the new folder itself.
  const whole = file('b.txt', 'y', { read: async () => { renameSync(folder, join(root, 'away')); symlinkSync(elsewhere, folder); return Buffer.from('y'); } });
  await expect(save(root, [file('a.txt', 'x'), whole])).rejects.toThrow('sample_save_failed');
  expect(all(elsewhere)).toEqual([]);
  for (const name of ['away', 'Garden (not finished)']) rmSync(join(root, name), { recursive: true });
  // A link where a file goes.
  const secret = join(elsewhere, 'kept.txt');
  writeFileSync(secret, 'kept');
  const link = file('a.txt', 'x', { read: async () => { symlinkSync(secret, join(folder, 'a.txt')); return Buffer.from('x'); } });
  await expect(save(root, [link])).rejects.toThrow('sample_save_failed');
  expect(readFileSync(secret, 'utf8')).toBe('kept');
  expect(all(root)).toEqual(['Garden (not finished)', 'Garden (not finished)/a.txt']);
});

test('what somebody puts into the unfinished folder outlives a failure, and nothing else does', async () => {
  const root = place();
  const folder = join(root, 'Garden (not finished)');
  const late = file('notes/b.txt', 'y', { read: async () => {
    writeFileSync(join(folder, 'notes/thesis.txt'), 'mine');
    // Something else under the name of a file from here.
    rmSync(join(folder, 'a.txt'));
    mkdirSync(join(folder, 'a.txt/mine'), { recursive: true });
    throw code('ENOSPC');
  } });
  await expect(save(root, [file('a.txt', 'x'), file('notes/a.txt', 'x'), file('plans/a.txt', 'x'), late])).rejects.toThrow('sample_save_full');
  expect(all(root)).toEqual(['Garden (not finished)', 'Garden (not finished)/a.txt', 'Garden (not finished)/a.txt/mine', 'Garden (not finished)/notes', 'Garden (not finished)/notes/thesis.txt']);
  expect(readFileSync(join(folder, 'notes/thesis.txt'), 'utf8')).toBe('mine');
});

// Drives with marks of their own.
const plainMarks: Marker = (now) => ({ id: '1', kind: now.isDirectory() ? 'folder' : now.isFile() ? 'file' : 'other', born: now.birthtimeNs });
const noTimes: Marker = (now) => ({ ...plainMarks(now), id: `${now.dev}:${now.ino}`, born: 0n });

for (const [what, own, put, kept] of [
  ['a link for a folder', 'notes', (path: string, elsewhere: string) => symlinkSync(elsewhere, path), (path: string) => lstatSync(path).isSymbolicLink()],
  ['a file for a folder', 'notes', (path: string) => writeFileSync(path, 'mine'), (path: string) => readFileSync(path, 'utf8') === 'mine'],
  ['a file for a file', 'a.txt', (path: string) => writeFileSync(path, 'mine'), (path: string) => readFileSync(path, 'utf8') === 'mine'],
  ['a folder for a folder', 'notes', (path: string) => mkdirSync(path), (path: string) => lstatSync(path).isDirectory()],
] as const) test(`what a person puts in stays after a failure: ${what}`, async () => {
  const [root, elsewhere] = [place(), place()];
  const path = join(root, 'Garden (not finished)', own);
  const late = file('b.txt', 'y', { read: async () => {
    // Longer than the step in which some systems count time.
    await Bun.sleep(30);
    rmSync(path, { recursive: true });
    put(path, elsewhere);
    throw code('ENOSPC');
  } });
  await expect(save(root, [file('a.txt', 'x'), file('notes/a.txt', 'x'), file('plans/a.txt', 'x'), late], undefined, undefined, plainMarks)).rejects.toThrow('sample_save_full');
  expect(kept(path)).toBe(true);
  // Everything from here is gone all the same.
  expect(all(root)).toEqual(['Garden (not finished)', `Garden (not finished)/${own}`]);
});

test('what a person writes into a file while others are saved stays, whatever its length', async () => {
  for (const words of ['y', 'x and mine', '']) {
    const root = place();
    const path = join(root, 'Garden (not finished)', 'notes/a.txt');
    const late = file('b.txt', 'y', { read: async () => { writeFileSync(path, words); throw code('ENOSPC'); } });
    await expect(save(root, [file('a.txt', 'x'), file('notes/a.txt', 'x'), late])).rejects.toThrow('sample_save_full');
    expect(all(root)).toEqual(['Garden (not finished)', 'Garden (not finished)/notes', 'Garden (not finished)/notes/a.txt']);
    expect(readFileSync(path, 'utf8')).toBe(words);
  }
});

test('nothing outside the new folder changes after a failure, not even a file with the same words', async () => {
  const [root, elsewhere] = [place(), place()];
  const notes = join(root, 'Garden (not finished)', 'notes');
  writeFileSync(join(elsewhere, 'a.txt'), 'x');
  const late = file('b.txt', 'y', { read: async () => { rmSync(notes, { recursive: true }); symlinkSync(elsewhere, notes); throw code('ENOSPC'); } });
  await expect(save(root, [file('a.txt', 'x'), file('notes/a.txt', 'x'), late], undefined, undefined, plainMarks)).rejects.toThrow('sample_save_full');
  expect(all(elsewhere)).toEqual(['a.txt']);
  // Not `all`, which also lists what is behind a link.
  expect(readdirSync(join(root, 'Garden (not finished)'))).toEqual(['notes']);
  expect(lstatSync(notes).isSymbolicLink()).toBe(true);
});

test('a drive that keeps no times gets the files, and after a failure only what a person wrote is left', async () => {
  const root = place();
  const files = [file('a.txt', 'x'), file('notes/a.txt', 'x')];
  const late = (before: () => void) => file('b.txt', 'y', { read: async () => { before(); throw code('ENOSPC'); } });
  expect((await save(root, files, undefined, undefined, noTimes)).path).toBe(join(root, 'Garden'));
  await expect(save(root, [...files, late(() => undefined)], undefined, undefined, noTimes)).rejects.toThrow('sample_save_full');
  expect(all(root)).toEqual(['Garden', 'Garden/a.txt', 'Garden/notes', 'Garden/notes/a.txt']);
  await expect(save(root, [...files, late(() => writeFileSync(join(root, 'Garden (not finished)/a.txt'), 'mine'))], undefined, undefined, noTimes)).rejects.toThrow('sample_save_full');
  expect(all(root)).toEqual(['Garden', 'Garden (not finished)', 'Garden (not finished)/a.txt', 'Garden/a.txt', 'Garden/notes', 'Garden/notes/a.txt']);
});

test('a drive that lets nothing take the place of an empty folder still gets the files, and no empty folders', async () => {
  const root = place();
  let refused = 0;
  const strict = (always: boolean) => async (from: PathLike, to: PathLike) => {
    if (always || existsSync(to)) { refused += 1; throw code('EEXIST'); }
    await rename(from, to);
  };
  expect((await save(root, [file('a.txt', 'x')], undefined, strict(false))).path).toBe(join(root, 'Garden'));
  expect(refused).toBe(1);
  await expect(save(root, [file('a.txt', 'x')], undefined, strict(true))).rejects.toThrow('sample_save_failed');
  expect(all(root)).toEqual(['Garden', 'Garden/a.txt']);
});

test('while files are missing the folder says so, and a failure takes only that folder away', async () => {
  const root = place();
  writeFileSync(join(root, 'mine.txt'), 'mine');
  let seen: string[] = [];
  const late = (error: Error) => file('b.txt', 'x', { read: async () => { seen = all(root); throw error; } });
  for (const [system, told] of [['ENOSPC', 'sample_save_full'], ['EDQUOT', 'sample_save_full'], ['EACCES', 'sample_save_denied'], ['EPERM', 'sample_save_denied'], ['EROFS', 'sample_save_denied'], ['ENOENT', 'sample_save_gone'], ['EIO', 'sample_save_failed']] as const) {
    await expect(save(root, [file('a.txt', 'x'), late(code(system))])).rejects.toThrow(told);
    expect(seen).toEqual(['Garden (not finished)', 'Garden (not finished)/a.txt', 'mine.txt']);
    expect(all(root)).toEqual(['mine.txt']);
  }
  await expect(save(root, [file('a.txt', 'x', { size: 9 })])).rejects.toThrow('sample_missing');
  // More than any drive holds: said before the first file.
  await expect(save(root, [file('a.txt', 'x', { size: 2 ** 60 })])).rejects.toThrow('sample_save_full');
  expect(all(root)).toEqual(['mine.txt']);
});

test('only the folder that was chosen is written to', async () => {
  const root = place();
  await expect(save(join(root, 'gone'), [file('a.txt', 'x')])).rejects.toThrow('sample_save_gone');
  await expect(save('relative', [file('a.txt', 'x')])).rejects.toThrow('sample_save_gone');
  writeFileSync(join(root, 'file'), 'x');
  await expect(save(join(root, 'file'), [file('a.txt', 'x')])).rejects.toThrow('sample_save_gone');
  mkdirSync(join(root, 'own/inner'), { recursive: true });
  for (const inner of ['own', 'own/inner']) await expect(save(join(root, inner), [file('a.txt', 'x')], join(root, 'own'))).rejects.toThrow('sample_save_own');
  mkdirSync(join(root, 'closed'));
  chmodSync(join(root, 'closed'), 0o555);
  await expect(save(join(root, 'closed'), [file('a.txt', 'x')])).rejects.toThrow('sample_save_denied');
  // Another folder takes its place while files are written.
  mkdirSync(join(root, 'moved'));
  const swap = file('a.txt', 'x', { read: async () => { renameSync(join(root, 'moved'), join(root, 'away')); mkdirSync(join(root, 'moved')); return Buffer.from('x'); } });
  await expect(save(join(root, 'moved'), [swap])).rejects.toThrow('sample_save_gone');
  expect(all(join(root, 'moved'))).toEqual([]);
});

test('a name is one that every system takes', () => {
  expect(folderName('Bệnh viện: A/B "x"?')).toBe('Bệnh viện - A B x');
  expect(folderName('../..')).toBe('Lumen');
  expect(folderName('.hidden.')).toBe('hidden');
});

function lumen(picker: Picker, runShown?: (command: string[]) => Promise<number>) {
  const temporary = temporaryHome();
  const garden = samplePackOf();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', picker, runShown,
    samples: carries([garden, { pack: { ...garden.pack, id: 'orchard', name: { en: 'Orchard', vi: 'Vườn cây' } }, data: garden.data }]) });
  const request = <T>(path: string, body: object) => dispatch(app.routes, new Request(`http://localhost/api/samples/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })) as Promise<T>;
  const audited = async () => (await dispatch(app.routes, new Request('http://localhost/api/audit')) as { events: { action: string; outcome: string }[] }).events.filter(({ action }) => action.includes('/samples/')).map(({ action, outcome }) => `${action} ${outcome}`).reverse();
  return { home: temporary.home, request, audited, close: () => { app.close(); temporary.cleanup(); } };
}

test('a page says which pack, and only the window of the system says where to', async () => {
  const root = place();
  const asked: unknown[] = [];
  const shown: string[][] = [];
  let answer: string[] | null = [`${root}/`];
  const s = lumen(async (kind, prompt) => { asked.push([kind, prompt]); return answer; }, async (command) => { shown.push(command); return 0; });
  try {
    const one = await s.request<SampleSaved & { path: string; saved: string }>('save', { locale: 'vi', id: 'garden' });
    expect(one.path).toBe(join(root, 'Vườn cộng đồng'));
    expect(asked).toEqual([['place', 'Chọn nơi đặt thư mục mới']]);
    for (const [path, text] of Object.entries(GARDEN)) expect(readFileSync(join(one.path, path), 'utf8')).toBe(text);
    const both = await s.request<SampleSaved & { path: string }>('save', { locale: 'en' });
    expect(readdirSync(both.path).sort()).toEqual(['Community garden', 'Orchard']);
    expect(all(join(both.path, 'Orchard')).filter((name) => /\.\w+$/.test(name))).toEqual(Object.keys(GARDEN).sort());

    await s.request('show', { saved: one.saved });
    expect(shown).toHaveLength(1);
    expect(shown[0]!.at(-1)).toContain(one.path);
    for (const body of [{ saved: one.path }, { saved: 'x' }, {}, { path: root }]) await expect(s.request('show', body)).rejects.toThrow('sample_saved_moved');
    renameSync(one.path, `${one.path} old`);
    mkdirSync(one.path);
    await expect(s.request('show', { saved: one.saved })).rejects.toThrow('sample_saved_moved');
    expect(shown).toHaveLength(1);

    const before = all(root);
    for (const body of [{ locale: 'en', id: 'garden', path: '/tmp' }, { locale: 'en', id: 7 }, { locale: 'fr', id: 'garden' }, {}]) await expect(s.request('save', body)).rejects.toThrow('invalid_request');
    await expect(s.request('save', { locale: 'en', id: '../garden' })).rejects.toThrow('sample_missing');
    answer = null;
    expect(await s.request<SampleSaved>('save', { locale: 'en', id: 'garden' })).toEqual({ cancelled: true });
    answer = [root, '/'];
    await expect(s.request('save', { locale: 'en', id: 'garden' })).rejects.toThrow('sample_save_failed');
    answer = [s.home];
    await expect(s.request('save', { locale: 'en', id: 'garden' })).rejects.toThrow('sample_save_own');
    // Two were saved and seven were refused. Closing the window and showing a folder change nothing.
    const told = await s.audited();
    expect(told.slice(0, 2)).toEqual(['POST /api/samples/save accepted', 'POST /api/samples/save accepted']);
    expect(told.slice(2).filter((line) => line.endsWith(' accepted'))).toEqual([]);
    expect(told).toHaveLength(9);
    expect(all(root)).toEqual(before);
    expect(existsSync(join(s.home, 'Community garden'))).toBe(false);
  } finally { s.close(); }
});

test('files that are not here come after a place was chosen, and not when none was', async () => {
  const root = place();
  const temporary = temporaryHome();
  const { pack, data } = samplePackOf();
  const asked: string[] = [];
  let answer: string[] | null = null;
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', samples: carries([{ pack: { ...pack, version: '4' } }]), picker: async () => answer,
    fetch: async (input, init) => { asked.push(new Request(input, init).url); return new Response(new Uint8Array(data)); } });
  const request = () => dispatch(app.routes, new Request('http://localhost/api/samples/save', { method: 'POST', body: JSON.stringify({ locale: 'en', id: 'garden' }), headers: { 'content-type': 'application/json' } })) as Promise<SampleSaved & { path: string }>;
  try {
    expect<SampleSaved>(await request()).toEqual({ cancelled: true });
    expect(asked).toEqual([]);
    answer = [root];
    const { path } = await request();
    expect(asked).toEqual([`https://tuturuuu.com/lumen/packs/garden/4/${pack.sha256}.zip`]);
    for (const [name, text] of Object.entries(GARDEN)) expect(readFileSync(join(path, name), 'utf8')).toBe(text);
  } finally { app.close(); temporary.cleanup(); }
});

test('one window at a time', async () => {
  const waiting = Promise.withResolvers<null>();
  const s = lumen(() => waiting.promise);
  try {
    const first = s.request('save', { locale: 'en', id: 'garden' });
    await Bun.sleep(20);
    await expect(s.request('save', { locale: 'en', id: 'orchard' })).rejects.toThrow('sample_saving');
    waiting.resolve(null);
    expect(await first).toEqual({ cancelled: true });
  } finally { s.close(); }
});

test('the folder is shown by the program of each system, as one argument', async () => {
  const root = place();
  const path = join(root, '-R $(x); y');
  mkdirSync(path);
  const { dev, ino } = lstatSync(path);
  const run: string[][] = [];
  for (const platform of ['darwin', 'win32', 'linux'] as const) await showSaved({ path, id: `${dev}:${ino}` }, async (command) => { run.push(command); return 0; }, platform);
  expect(run).toEqual([['/usr/bin/open', '-R', path], [win32.join(windowsFolder(), 'explorer.exe'), `/select,${path}`], ['xdg-open', path]]);
  await expect(showSaved({ path, id: `${dev}:${ino}` }, async () => 1, 'darwin')).rejects.toThrow('sample_show_failed');
});

test('every pack that comes with Lumen is saved whole, byte for byte', async () => {
  const root = place();
  const samples = new Samples(async () => sampleAssets());
  const packs = [];
  for (const { id } of await samples.list()) { const { pack, files } = await samples.open(id); packs.push({ name: pack.name.vi, files }); }
  const { path } = await savePacks({ chosen: root, name: 'All', unfinished: 'All (not finished)', packs, own: '/nowhere' });
  for (const { name, files } of packs) for (const item of files) expect(readFileSync(join(path, folderName(name), item.path)).equals(await item.read())).toBe(true);
  const written = readdirSync(path, { recursive: true, withFileTypes: true });
  expect(written.filter((item) => item.isFile())).toHaveLength(packs.reduce((sum, { files }) => sum + files.length, 0));
  expect(written.every((item) => item.isFile() || item.isDirectory())).toBe(true);
}, 60_000);
