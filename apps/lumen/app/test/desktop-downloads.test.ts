import { afterEach, expect, spyOn, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { until } from './start-helpers';

const { keepDownloads } = createRequire(import.meta.url)('../desktop/downloads.cjs');
type Answer = { canceled: boolean; filePath: string };
type How = { sameDisk?: () => boolean; copy?: (from: string, to: string) => Promise<void>; settle?: number };

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

/** A file from the page. It is written where Electron is told, and stays unfinished until `finish`. */
class Item extends EventEmitter {
  held = '';
  cancelled = false;
  constructor(readonly name: string) { super(); }
  getFilename = () => this.name;
  getURL = () => `blob:${this.name}`;
  setSavePath = (path: string) => { this.held = path; writeFileSync(path, 'half'); };
  cancel = () => { this.cancelled = true; rmSync(this.held, { force: true }); this.emit('done', {}, 'cancelled'); };
  finish(text = 'new') { writeFileSync(this.held, text); this.emit('done', {}, 'completed'); }
}

function setup(how: How = {}) {
  const root = mkdtempSync(join(tmpdir(), 'downloads-'));
  folders.push(root);
  const folder = join(root, 'own');
  const place = join(root, 'place');
  mkdirSync(place);
  mkdirSync(folder);
  writeFileSync(join(folder, 'from before'), 'x');
  const now = { asking: false, closing: false };
  const asked: { name: string; answer: (value: Answer) => void }[] = [];
  const told: { message: string }[] = [];
  const ends: string[] = [];
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const dialog = {
    showSaveDialog: (_win: unknown, { defaultPath }: { defaultPath: string }) => new Promise<Answer>((answer) => { asked.push({ name: defaultPath, answer }); }),
    showMessageBox: async (_win: unknown, words: { message: string }) => { told.push(words); },
  };
  const downloads = keepDownloads({ folder, win: () => win, dialog, vi: () => false, asking: () => now.asking, closing: () => now.closing, told: (url: string, state: string) => { ends.push(`${url} ${state}`); }, settle: 10, ...how });
  return {
    folder, place, now, asked, told, ends, win, downloads, target: join(place, 'a.json'),
    begin(name = 'a.json') { const item = new Item(name); downloads.take({ preventDefault() {} }, item); return item; },
    /** Which question is open, once it is there. */
    async question(n = 1) { await until(() => asked.length >= n, 2_000); return asked[n - 1]!; },
    save: (path: string) => ({ canceled: false, filePath: path }),
    here: () => readdirSync(place).sort(),
    kept: () => (existsSync(folder) ? readdirSync(folder) : []),
  };
}
const settled = () => Bun.sleep(60);

test('a file comes to the chosen place once it is whole, and nothing stays in the folder', async () => {
  const lumen = setup();
  expect(lumen.kept()).toEqual([]);
  const item = lumen.begin();
  expect(statSync(lumen.folder).mode & 0o777).toBe(0o700);
  (await lumen.question()).answer(lumen.save(lumen.target));
  await settled();
  expect([lumen.here(), lumen.ends]).toEqual([[], []]);
  item.finish();
  await until(() => lumen.ends.length, 2_000);
  // The page hears it only once the file is there.
  expect([lumen.ends, readFileSync(lumen.target, 'utf8')]).toEqual([['blob:a.json completed'], 'new']);
  await settled();
  expect([readFileSync(lumen.target, 'utf8'), lumen.here(), lumen.kept(), lumen.told]).toEqual(['new', ['a.json'], [], []]);
});

test('an older file is replaced only when the person agreed to it', async () => {
  const lumen = setup();
  writeFileSync(lumen.target, 'older');
  lumen.begin().finish();
  (await lumen.question()).answer(lumen.save(lumen.target));
  await until(() => readFileSync(lumen.target, 'utf8') === 'new', 2_000);

  // This one comes after the answer, so macOS never asked about it.
  const other = join(lumen.place, 'b.json');
  const item = lumen.begin('b.json');
  (await lumen.question(2)).answer(lumen.save(other));
  await settled();
  writeFileSync(other, 'came meanwhile');
  item.finish();
  const again = await lumen.question(3);
  expect([again.name, readFileSync(other, 'utf8')]).toEqual(['b.json', 'came meanwhile']);
  again.answer({ canceled: true, filePath: '' });
  await settled();
  expect([readFileSync(other, 'utf8'), lumen.kept()]).toEqual(['came meanwhile', []]);
});

test.each([true, false])('an answer that comes because Lumen leaves writes nothing (older file there: %p)', async (older) => {
  const lumen = setup();
  if (older) writeFileSync(lumen.target, 'older');
  lumen.begin().finish();
  const question = await lumen.question();
  lumen.now.closing = true;
  expect(lumen.downloads.leave(1_000)).toBeUndefined();
  question.answer(lumen.save(lumen.target));
  await settled();
  expect([lumen.here(), older && readFileSync(lumen.target, 'utf8'), lumen.kept(), lumen.asked.length]).toEqual([older ? ['a.json'] : [], older && 'older', [], 1]);
});

test('the red button ends the question, also when its news comes last. It is asked again if Lumen stays', async () => {
  const lumen = setup({ settle: 40 });
  writeFileSync(lumen.target, 'older');
  lumen.begin().finish();
  (await lumen.question()).answer(lumen.save(lumen.target));
  await Bun.sleep(5);
  lumen.now.asking = true;
  lumen.win.emit('close');
  await Bun.sleep(150);
  expect([readFileSync(lumen.target, 'utf8'), lumen.asked.length]).toEqual(['older', 1]);
  lumen.now.asking = false;
  (await lumen.question(2)).answer(lumen.save(lumen.target));
  await until(() => readFileSync(lumen.target, 'utf8') === 'new', 2_000);
});

test('someone who goes back from quitting can still save', async () => {
  const lumen = setup();
  lumen.begin().finish();
  const question = await lumen.question();
  lumen.now.asking = true;
  await settled();
  lumen.now.asking = false;
  question.answer(lumen.save(lumen.target));
  await until(() => lumen.here().length, 2_000);
  await settled();
  expect([readFileSync(lumen.target, 'utf8'), lumen.asked.length]).toEqual(['new', 1]);
});

test('leaving gives up what has no place, and waits for what has one, but not for ever', async () => {
  const lumen = setup();
  const item = lumen.begin();
  const next = lumen.begin('b.json');
  (await lumen.question()).answer(lumen.save(lumen.target));
  await settled();
  lumen.now.closing = true;
  const begun = Date.now();
  await lumen.downloads.leave(50);
  expect(Date.now() - begun).toBeGreaterThanOrEqual(45);
  expect([item.cancelled, next.cancelled, lumen.here()]).toEqual([false, true, []]);
  const saving = lumen.downloads.leave(5_000);
  item.finish();
  await saving;
  expect([lumen.here(), lumen.asked.length]).toEqual([['a.json'], 1]);
  lumen.downloads.clear();
  expect(existsSync(lumen.folder)).toBe(false);
});

test('on another disk the whole file is there before it takes the name', async () => {
  const seen: string[][] = [];
  const lumen = setup({ sameDisk: () => false, copy: async (from, to) => { copyFileSync(from, to); seen.push([...lumen.here(), readFileSync(lumen.target, 'utf8')]); } });
  writeFileSync(lumen.target, 'older');
  lumen.begin().finish();
  (await lumen.question()).answer(lumen.save(lumen.target));
  await until(() => readFileSync(lumen.target, 'utf8') === 'new', 2_000);
  await settled();
  expect(seen).toEqual([[expect.stringMatching(/^\.a\.json\..+\.partial$/), 'a.json', 'older']]);
  expect(lumen.here()).toEqual(['a.json']);
});

test('the copy for another disk has all the bytes, and does not insist on rights that a drive may not hold', async () => {
  const lumen = setup({ sameDisk: () => false });
  writeFileSync(lumen.target, 'older');
  const item = lumen.begin();
  const text = 'invented '.repeat(300_000);
  item.finish(text);
  chmodSync(item.held, 0o640);
  (await lumen.question()).answer(lumen.save(lumen.target));
  await until(() => lumen.ends.length, 5_000);
  expect([lumen.ends, lumen.here(), readFileSync(lumen.target, 'utf8') === text, statSync(lumen.target).mode & 0o777]).toEqual([['blob:a.json completed'], ['a.json'], true, 0o600]);
});

test.each([
  ['EIO', true, 'interrupted'], ['EIO', false, 'interrupted'], ['ENOTSUP', true, 'completed'], ['ENOTSUP', false, 'completed'],
] as const)('the file is on the disk before it takes the name (%s, same disk: %p)', async (code, sameDisk, state) => {
  const lumen = setup({ sameDisk: () => sameDisk });
  writeFileSync(lumen.target, 'older');
  const seen: string[] = [];
  const open = fs.open;
  const spy = spyOn(fs, 'open').mockImplementation(async (...args) => {
    const file = await open(...args);
    file.sync = async () => { seen.push(readFileSync(lumen.target, 'utf8')); throw Object.assign(new Error(code), { code }); };
    return file;
  });
  try {
    lumen.begin().finish();
    (await lumen.question()).answer(lumen.save(lumen.target));
    await until(() => lumen.ends.length, 2_000);
    await settled();
  } finally { spy.mockRestore(); }
  expect([seen, lumen.ends, lumen.here(), readFileSync(lumen.target, 'utf8')]).toEqual([['older'], [`blob:a.json ${state}`], ['a.json'], state === 'completed' ? 'new' : 'older']);
});

test('a full disk and a download that breaks off are told, and the older file stays', async () => {
  const full = setup({ sameDisk: () => false, copy: async (_from, to) => { writeFileSync(to, 'ha'); throw new Error('No space left on device'); } });
  writeFileSync(full.target, 'older');
  full.begin().finish();
  (await full.question()).answer(full.save(full.target));
  await until(() => full.told.length, 2_000);
  await settled();
  expect([full.told[0]!.message, full.ends, full.here(), readFileSync(full.target, 'utf8'), full.kept()]).toEqual(['The file could not be saved.', ['blob:a.json interrupted'], ['a.json'], 'older', []]);

  const broken = setup();
  const item = broken.begin();
  (await broken.question()).answer(broken.save(broken.target));
  item.emit('done', {}, 'interrupted');
  await until(() => broken.told.length, 2_000);
  await settled();
  expect([broken.here(), broken.kept(), broken.ends]).toEqual([[], [], ['blob:a.json interrupted']]);
});

test('Cancel saves nothing and says nothing', async () => {
  const lumen = setup();
  const item = lumen.begin();
  (await lumen.question()).answer({ canceled: true, filePath: '' });
  await settled();
  expect([item.cancelled, lumen.here(), lumen.kept(), lumen.told, lumen.ends]).toEqual([true, [], [], [], ['blob:a.json cancelled']]);
});
