import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { CLOSED, prepareReader, readerFailed, readerReady, REST, stopPreparing } from '../src/data/picture-run';
import { pageWords, pictureReader, pictureWords } from '../src/data/picture-words';
import { READY_PICTURE } from '../src/data/ready-picture';
import { memoryKeychain, temporaryHome } from './helpers';
import { says } from './pdf-files';
import { note, scan, sheet } from './scan-files';

/** Every start of the reader is written down here: behind which wall, and whether it got Lumen's own picture or a file. */
type Start = `${'own' | 'file'} ${'closed' | 'writes' | 'none'}`;
const mac = test.skipIf(pictureReader() !== 'Apple Vision');
const own = Buffer.from(READY_PICTURE, 'base64');
const spawn = Bun.spawn;
const rest = REST.ms;
let starts: Start[] = [];
/** Starts that fail, as they do when the wall cannot be set up. */
let fails: (start: Start, before: number) => boolean | 'missing' = () => false;
let spy: ReturnType<typeof spyOn>;
beforeEach(async () => {
  fails = () => false;
  spy = spyOn(Bun, 'spawn').mockImplementation(((command: string[], options: { stdin: Uint8Array }) => {
    if (!Array.isArray(command) || !command.includes('/usr/bin/osascript')) return spawn(command, options);
    const wall = command[0] !== '/usr/bin/sandbox-exec' ? 'none' : command[2] === CLOSED ? 'closed' : 'writes';
    const start: Start = `${Buffer.compare(Buffer.from(options.stdin), own) ? 'file' : 'own'} ${wall}`;
    const fail = fails(start, starts.filter((one) => one === start).length);
    starts.push(start);
    if (fail === 'missing') throw Object.assign(new Error('no such program'), { code: 'ENOENT' });
    return spawn(fail ? ['/usr/bin/false'] : command, options);
  }) as never);
  // Nothing is known of the tests before. The first start of a process gets the reader ready, which takes long on a new macOS.
  REST.ms = 0;
  await readerReady(undefined, true);
  REST.ms = rest;
  starts = [];
}, 240_000);
afterEach(() => { spy.mockRestore(); REST.ms = rest; });
/** As when Lumen was just started. */
const fresh = () => { const start = readerReady(undefined, true); start.catch(() => {}); return start; };

mac('files are read only behind the closed wall, after Lumen’s own picture, also many at once', async () => {
  // macOS has nothing prepared yet, so the closed wall fails the first time.
  fails = (start, before) => start === 'own closed' && !before;
  void fresh();
  await Promise.all([...Array.from({ length: 4 }, (_, at) => pictureWords(Buffer.concat([note, Buffer.from([at])]), 'en')), pageWords(scan([sheet]), [''], [1])]);
  expect(starts).toEqual(['own closed', 'own writes', 'own closed', ...Array<Start>(5).fill('file closed')]);
}, 120_000);

mac('one failure of Lumen’s own picture never takes the wall away', async () => {
  for (const once of ['own closed', 'own writes'] as const) {
    starts = [];
    fails = (start, before) => start === once && !before || (once === 'own writes' && start === 'own closed' && !before);
    await fresh();
    expect(await pictureWords(note, 'en')).toContain('ward office');
    expect(starts.at(-1)).toBe('file closed');
    expect(starts.filter((start) => start.endsWith('none') || start === 'file writes')).toEqual([]);
  }
}, 120_000);

mac('without the wall no file is read, whatever is missing, and it is tried again only after a rest', async () => {
  for (const how of [true, 'missing'] as const) {
    starts = [];
    fails = () => how;
    REST.ms = rest;
    await expect(fresh()).rejects.toMatchObject({ code: 'data_media_unready' });
    await expect(pictureWords(note, 'en')).rejects.toMatchObject({ code: 'data_media_unready' });
    await expect(pageWords(scan([sheet]), [''], [1])).rejects.toMatchObject({ code: 'data_media_unready' });
    // What is typed in a PDF is there all the same.
    expect(await pageWords(scan([says('Typed'), sheet]), ['Typed', ''], [2])).toMatchObject({ text: 'Typed\n\n', left: [2], unready: true });
    expect(starts).toEqual(['own closed', 'own writes', 'own closed', 'own writes']);
    expect(readerFailed()).toBe(true);
    fails = () => false;
    REST.ms = 0;
    starts = [];
    expect(await pictureWords(note, 'en')).toContain('ward office');
    expect(starts).toEqual(['own closed', 'file closed']);
  }
}, 120_000);

mac('a file that suddenly cannot be read is tried a second time, after macOS was made ready again', async () => {
  fails = (start, before) => start === 'file closed' && !before;
  expect(await pictureWords(note, 'en')).toContain('ward office');
  expect(starts).toEqual(['file closed', 'own closed', 'file closed']);
}, 60_000);

mac('stopped while it gets ready, nothing is read, and the next start works', async () => {
  const start = fresh();
  const waiting = pictureWords(note, 'en');
  waiting.catch(() => {});
  stopPreparing();
  await expect(start).rejects.toMatchObject({ name: 'AbortError' });
  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  expect([starts.filter((one) => one.startsWith('file')), readerFailed()]).toEqual([[], false]);
  await prepareReader();
  expect(await pictureWords(note, 'en')).toContain('ward office');
}, 60_000);

mac('a folder says why its pictures wait, and reads them by itself once the wall is there', async () => {
  const data = temporaryHome(), files = temporaryHome();
  const app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const rows = () => Object.fromEntries((app.store.db.query('SELECT path, state, reason, record_id AS record FROM mind_files').all() as { path: string; state: string; reason: string | null; record: string | null }[]).map(({ path, ...row }) => [path, row]));
  const failures: number[] = [];
  const scanAll = () => app.mind.sources.scan(new AbortController().signal, () => {});
  try {
    const root = join(realpathSync(files.home), 'Papers');
    mkdirSync(root);
    for (const [name, bytes] of Object.entries({ 'note.jpg': note, 'scan.pdf': scan([sheet]), 'mixed.pdf': scan([says('The harbour opens at seven in the morning'), sheet]), 'plan.md': 'The plan.' })) writeFileSync(join(root, name), bytes);
    await app.mind.sources.connect([root], true);
    const mixed = () => String(app.store.getRecord(rows()['mixed.pdf']!.record!).data.text);
    fails = () => true;
    await fresh().catch(() => {});
    const tried = starts.length;
    for (let look = 0; look < 3; look += 1) { await scanAll(); failures.push(starts.length); }
    expect(rows()).toMatchObject({ 'note.jpg': { state: 'failed', reason: 'data_media_unready' }, 'scan.pdf': { state: 'failed', reason: 'data_media_unready' }, 'mixed.pdf': { state: 'done' }, 'plan.md': { state: 'done' } });
    expect(mixed()).toBe('(Pages not read completely: 2.)\n\nThe harbour opens at seven in the morning');
    // Not at every look.
    expect(failures).toEqual([tried, tried, tried]);
    fails = () => false;
    REST.ms = 0;
    await prepareReader();
    await scanAll();
    expect(rows()).toMatchObject({ 'note.jpg': { state: 'done' }, 'scan.pdf': { state: 'done' }, 'mixed.pdf': { state: 'done' } });
    expect(mixed()).toContain('(Page 2: text read from the picture');
    expect(starts.filter((one) => one.startsWith('file') && one !== 'file closed')).toEqual([]);
  } finally { app.close(); data.cleanup(); files.cleanup(); }
}, 120_000);
