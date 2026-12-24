import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { pageReader } from '../src/data/picture-words';
import { RawStore } from '../src/data/raw-store';
import { cloud, flagsOf } from '../src/mind/in-cloud';
import { Allowed } from '../src/mind/secret-files';
import { SourceFiles } from '../src/previews/source-file';
import { ReadAgain } from '../src/read-again/service';
import { memoryKeychain, temporaryHome } from './helpers';
import { says as line, wordFile, zip } from './office-files';
import { says } from './pdf-files';
import { scan, sheet } from './scan-files';

const mac = test.skipIf(!pageReader());
const TYPED = 'The harbour opens at seven in the morning';
let data: ReturnType<typeof temporaryHome>, files: ReturnType<typeof temporaryHome>, app: ReturnType<typeof openApp>, root: string;
/** macOS lets nobody set the mark of a file that is only in iCloud, so what the system says of it is played here. */
const away = new Set<string>();
/** Every file of a source whose content was asked for. */
const read: string[] = [];
let spies: { mockRestore: () => void }[] = [];
beforeEach(() => {
  data = temporaryHome(); files = temporaryHome();
  root = join(realpathSync(files.home), 'Papers');
  mkdirSync(root);
  away.clear();
  const opened = Allowed.prototype.opened;
  spies = [spyOn(cloud, 'only').mockImplementation((path) => away.has(path)), spyOn(Allowed.prototype, 'opened').mockImplementation(function (this: Allowed, file) {
    const same = opened.call(this, file);
    return same && { ...same, read: (mark) => { read.push(file.path); return same.read(mark); } };
  })];
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
});
afterEach(() => { app.close(); for (const spy of spies) spy.mockRestore(); data.cleanup(); files.cleanup(); });

const look = async () => { read.length = 0; await app.mind.sources.scan(new AbortController().signal, () => {}); return [...read].sort(); };
const again = () => new ReadAgain(app.store, new RawStore(data.home, app.store), () => app.mind.settings().running);
const text = (path: string) => String(app.store.getRecord((app.db.query('SELECT record_id AS id FROM mind_files WHERE path = ?').get(path) as { id: string }).id).data.text ?? '');
const remembered = () => app.store.getSetting('files.reader.scans');
/** What an earlier version of Lumen read of these, with the text it gave then. */
function older(paths: string[], was = TYPED) {
  for (const path of paths) {
    const { id } = app.db.query('SELECT record_id AS id FROM mind_files WHERE path = ?').get(path) as { id: string };
    app.store.updateRecord(id, { ...app.store.getRecord(id).data, text: was }, undefined, 'import');
    app.db.query('UPDATE mind_files SET text_hash = ?, updated_at = 1 WHERE path = ?').run(createHash('sha256').update(was).digest('hex'), path);
  }
}
const names = async (work: ReadAgain) => { read.length = 0; const { differ, edited, away } = await work.settled(); return [differ, edited, away].map((list) => list.files.map(({ name }) => name).sort()); };

test.skipIf(process.platform !== 'darwin')('the system tells the flags of a file without opening it', () => {
  spies[0]!.mockRestore();
  const path = join(root, 'plan.md');
  writeFileSync(path, 'The plan.');
  expect([typeof flagsOf(path), cloud.only(path), flagsOf(join(root, 'none.md')), cloud.only(join(root, 'none.md'))]).toEqual(['number', false, null, false]);
});

mac('a file that is only in iCloud is not opened to compare it, nothing is said about it, and it is found once it is on this Mac', async () => {
  const later = { 'up.pdf': scan([says(TYPED), sheet]), 'up.docx': wordFile(line('The new text of the letter')) };
  for (const [name, bytes] of Object.entries({ ...later, 'here.pdf': scan([says(TYPED), sheet, '']) })) writeFileSync(join(root, name), bytes);
  writeFileSync(`${root}.zip`, zip({ 'packed.pdf': scan([says(TYPED), sheet, '', '']) }));
  await app.mind.sources.connect([root, `${root}.zip`], true);
  await look();
  older(['up.pdf', 'up.docx', 'here.pdf', 'packed.pdf']);
  for (const name of Object.keys(later)) away.add(join(root, name));
  away.add(`${root}.zip`);

  const work = again();
  expect([await names(work), read]).toEqual([[['here.pdf'], [], []], ['here.pdf']]);
  expect(await work.run()).toMatchObject({ read: 1, left: [] });
  // They are not forgotten, although nothing else is left.
  expect([await names(again()), read]).toEqual([[[], [], []], []]);
  expect(remembered()).toMatch(/ \d{13}$/);

  away.clear();
  const back = again();
  expect(await names(back)).toEqual([['packed.pdf', 'up.docx', 'up.pdf'], [], []]);
  // Gone to iCloud between the look and the press.
  away.add(join(root, 'up.pdf'));
  read.length = 0;
  expect(await back.run()).toMatchObject({ read: 2, more: 0, left: [{ name: 'up.pdf', why: 'cloud' }] });
  expect([read.sort(), text('up.pdf')]).toEqual([['packed.pdf', 'up.docx'], TYPED]);
}, 120_000);

mac('a PDF that is looked at once more because pictures are read now waits while it is only in iCloud', async () => {
  for (const [name, bytes] of Object.entries({ 'up.pdf': scan([says(TYPED), sheet]), 'here.pdf': scan([says(TYPED), sheet, '']) })) writeFileSync(join(root, name), bytes);
  await app.mind.sources.connect([root]);
  await look();
  const before = text('up.pdf');
  expect(before).toContain(TYPED);
  away.add(join(root, 'up.pdf'));
  app.mind.sources.seePictures(app.mind.sources.list()[0]!.id, true);
  expect(new Set(await look())).toEqual(new Set(['here.pdf']));
  expect([await look(), text('up.pdf')]).toEqual([[], before]);
  away.clear();
  expect(new Set(await look())).toEqual(new Set(['up.pdf']));
  expect(text('up.pdf').length).toBeGreaterThan(before.length);
  expect(await look()).toEqual([]);
}, 120_000);

mac('a PDF that is renamed while it waits in iCloud keeps its record, and its scanned pages are read once it is on this Mac', async () => {
  const [untouched, whole] = ['plain.pdf', 'whole.pdf'];
  // Times that are not in whole seconds, as a Mac writes them.
  const put = (name: string, pages: string[], ms: number) => { writeFileSync(join(root, name), scan(pages)); utimesSync(join(root, name), ms / 1_000, ms / 1_000); };
  put('minutes.pdf', [says(TYPED), sheet], 1_790_000_000_123);
  put(untouched, [says('The pier opens at nine'), sheet, ''], 1_790_000_001_234);
  // One from before 1970 without scanned pages.
  put(whole, [says('The lighthouse was built by hand')], -400_000_000_877);
  await app.mind.sources.connect([root]);
  await look();
  const { id } = app.mind.sources.list()[0]!;
  const rows = () => app.db.query('SELECT path, state, record_id AS record FROM mind_files ORDER BY path').all() as { path: string; state: string; record: string }[];
  const record = (path: string) => rows().find((row) => row.path === path)!.record;
  const [mine, plain, old] = [record('minutes.pdf'), record(untouched), record(whole)];
  const now = (of: string) => app.store.getRecord(of).data;
  app.store.updateRecord(mine, { ...now(mine), topics: 'My own topic' });
  // Where the history was tidied up, only the record itself shows that nobody changed it.
  app.db.query("UPDATE record_versions SET kind = 'baseline' WHERE record_id = ?").run(plain);
  const before = String(now(mine).text);

  for (const name of ['minutes.pdf', untouched, whole]) away.add(join(root, name));
  const removed = () => { const { deleted, kept } = app.mind.sources.plan(id); return [deleted, kept]; };
  const page = async (of: string) => { const file = await new SourceFiles(app.store, data.home).about(of); return [file?.trouble, file?.changed]; };
  const was = removed();
  expect(was).toEqual([2, 1]);
  app.mind.sources.seePictures(id, true);
  expect(await look()).toEqual([]);
  // Waiting is no change of the file or of the record.
  expect([removed(), await page(mine), await page(plain), await page(old)]).toEqual([was, [undefined, undefined], [undefined, undefined], [undefined, undefined]]);

  const rename = (from: string, to: string) => { renameSync(join(root, from), join(root, to)); away.add(join(root, to)); };
  rename('minutes.pdf', 'harbour.pdf');
  rename(whole, 'tower.pdf');
  // A new name is a new file, so it is opened to see which one it is.
  expect(new Set(await look())).toEqual(new Set(['harbour.pdf', 'tower.pdf']));
  const there = (name: string) => [{ path: name, state: 'done', record: mine }, { path: untouched, state: 'done', record: plain }, { path: 'tower.pdf', state: 'done', record: old }];
  expect(rows()).toEqual(there('harbour.pdf'));
  expect(now(mine)).toMatchObject({ title: 'harbour', topics: 'My own topic', text: before });
  // Turned off and on, it is marked only once, so it is still known.
  app.mind.sources.seePictures(id, false);
  app.mind.sources.seePictures(id, true);
  expect(await look()).toEqual([]);
  rename('harbour.pdf', 'agenda.pdf');
  expect(new Set(await look())).toEqual(new Set(['agenda.pdf']));
  expect(rows()).toEqual(there('agenda.pdf'));

  away.clear();
  expect(new Set(await look())).toEqual(new Set(['agenda.pdf', untouched, 'tower.pdf']));
  expect(rows()).toEqual(there('agenda.pdf'));
  expect(String(now(mine).text).length).toBeGreaterThan(before.length);
  expect(now(mine).topics).toBe('My own topic');
  expect(await look()).toEqual([]);
}, 120_000);
