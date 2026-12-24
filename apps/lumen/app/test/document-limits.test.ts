import { expect, spyOn, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { readInstance } from '../src/cli-instance';
import { Eraser } from '../src/data/erase';
import { RawStore } from '../src/data/raw-store';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import type { Source } from '../src/mind/types';
import { tokenPath } from '../src/paths';
import { memoryKeychain, temporaryHome } from './helpers';
import { workbook } from './office-files';
import { type OwnProcess, recorded, signalOwn } from './own-processes';
import { cli, end, START, until } from './start-helpers';

const unix = test.skipIf(process.platform === 'win32');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('a workbook with a small rule is read', async () => {
  expect((await extractDocument(workbook('A1:A9'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).text).toContain('7');
}, 30_000);

// Made with openpyxl 3.1.5, which writes these parts under other names than Excel: a sheet each with a chart, a picture, a comment, a table and a link.
test('a workbook of another program is read with a chart, a picture, a comment or a table in it', async () => {
  const { text } = await extractDocument(readFileSync(join(import.meta.dir, 'fixtures', 'openpyxl.xlsx')), XLSX);
  expect(text).toBe(['Chart', 'Picture', 'Comment', 'Table', 'Link'].map((name) => [name, 'Item\tPrice', ...[1, 2, 3].map((n) => `${name} ${n}\t${n}`)].join('\n')).join('\n'));
}, 30_000);

test('a formula without a stored result is given as the formula, and a result as it is, also when it is zero or empty', async () => {
  // Made with openpyxl 3.1.5, which stores no results. One number and one formula are links.
  const { text } = await extractDocument(readFileSync(join(import.meta.dir, 'fixtures', 'openpyxl-formulas.xlsx')), XLSX);
  expect(text.split('\n')).toEqual(['Sums', 'Item\tPrice\tTwice', 'Tray\t35\t=B2*2 [not calculated]', 'Rack\t120\t=B3*2 [not calculated]']);
  const cells = [
    ['', '<f>1-1</f><v>0</v>'], ['t="str"', '<f>IF(1,"","x")</f><v></v>'], ['t="b"', '<f>1&gt;2</f><v>0</v>'], ['t="e"', '<f>1/0</f><v>#DIV/0!</v>'],
    ['', '<f t="shared" ref="E1:F1" si="0">A1+1</f>'], ['', '<f t="shared" si="0"/>'], ['', '<f t="shared" si="9"/><v></v>'], ['t="str"', '<f>"a"</f><v>a</v>'],
  ].map(([kind, inside], at) => `<c r="${'ABCDEFGH'[at]}1" ${kind}>${inside}</c>`);
  const made = await extractDocument(workbook('A1:A9', 1, '', `<row r="1">${cells.join('')}</row>`), XLSX);
  expect(made.text.split('\n')[1]!.split('\t')).toEqual(['0', '', 'false', '#DIV/0!', '=A1+1 [not calculated]', '=B1+1 [not calculated]', '[not calculated]', 'a']);
}, 30_000);

unix('a spreadsheet in a connected folder does not stop Lumen from answering, at this start or the next', async () => {
  /** Connects a folder holding one workbook, then starts Lumen `starts` times. */
  const answers = async (range: string, starts: number) => {
    const { home, cleanup } = temporaryHome();
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-audit-folder-')));
    const seen: boolean[] = [];
    try {
      const file = workbook(range);
      writeFileSync(join(folder, 'costs.xlsx'), file);
      const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
      await app.mind.sources.connect([folder]);
      app.close();
      for (let start = 1; start <= starts; start += 1) {
        const child = cli(home);
        try {
          const ready = await until(() => { try { return child.exitCode !== null || readInstance(home)?.pid === child.pid; } catch { return false; } }, START) && child.exitCode === null;
          // The first look at connected folders comes 1.5 seconds after the data is opened.
          if (ready) await Bun.sleep(3_000);
          const answered = ready && await fetch(`http://127.0.0.1:${readInstance(home)!.port}/`, { signal: AbortSignal.timeout(3_000) }).then((response) => response.ok, () => false);
          seen.push(answered);
        } finally { await end(child); }
        rmSync(join(home, 'lumen.instance.lock'), { force: true });
      }
      return seen;
    } finally {
      rmSync(folder, { recursive: true, force: true });
      cleanup();
    }
  };
  // The same workbook with a small rule: Lumen starts and answers.
  expect(await answers('A1:A9', 1)).toEqual([true]);
  expect(await answers('A1:Z1048576', 2)).toEqual([true, true]);
}, 4 * START);

test('names and rules over whole sheets are left out, and the cells are still read', async () => {
  const names = '<definedNames><definedName name="all">Costs!$A$1:$XFD$1048576</definedName></definedNames>';
  expect((await extractDocument(workbook('A1:XFD1048576', 1, names), XLSX)).text).toContain('7');
}, 20_000);

// Row 4,294,967,295 makes the parser count through every row before it.
const endless = () => workbook('A1', 4_294_967_295);

test('a document that never ends, or needs too much memory, is refused and its process is gone', async () => {
  const start = performance.now();
  await expect(extractDocument(endless(), XLSX, undefined, { ...READ_LIMITS, ms: 1_500 })).rejects.toMatchObject({ code: 'data_file_heavy' });
  await expect(extractDocument(workbook('A1:A9'), XLSX, undefined, { ...READ_LIMITS, bytes: 1_024 })).rejects.toMatchObject({ code: 'data_file_heavy' });
  const stop = new AbortController();
  const stopped = extractDocument(endless(), XLSX, stop.signal);
  setTimeout(() => stop.abort(), 300);
  await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
  expect(performance.now() - start).toBeLessThan(10_000);
  if (process.platform !== 'win32') {
    const mine = Bun.spawnSync(['ps', '-axo', 'ppid=,command=']).stdout.toString().split('\n').filter((line) => Number(line.trim().split(/\s+/)[0]) === process.pid && line.includes('document-child'));
    expect(mine).toEqual([]);
  }
  expect((await extractDocument(workbook('A1:A9'), XLSX)).text).toContain('7');
}, 30_000);

test('stopping also reaches a document that waits for its turn', async () => {
  const [busy, waits] = [new AbortController(), new AbortController()];
  const running = [endless(), endless()].map((file) => extractDocument(file, XLSX, busy.signal).catch((error) => error.name));
  try {
    const waiting = extractDocument(workbook('A1:A9'), XLSX, waits.signal).catch((error) => error.name);
    await Bun.sleep(100);
    waits.abort();
    expect(await Promise.race([waiting, Bun.sleep(5_000).then(() => 'still waiting')])).toBe('AbortError');
  } finally { busy.abort(); }
  expect(await Promise.all(running)).toEqual(['AbortError', 'AbortError']);
  // Both places are free again, and no more than those.
  const texts = await Promise.all([1, 2, 3].map(() => extractDocument(workbook('A1:A9'), XLSX)));
  expect(texts.every(({ text }) => text.includes('7'))).toBe(true);
}, 60_000);

unix.each(['SIGTERM', 'SIGKILL'] as const)('a file still being read does not outlive Lumen (%s)', async (signal) => {
  const { home, cleanup } = temporaryHome();
  const child = cli(home);
  const instance = () => { try { return readInstance(home); } catch { return null; } };
  const reader = () => Number(Bun.spawnSync(['ps', '-axo', 'pid=,ppid=,command=']).stdout.toString().split('\n').map((line) => line.trim().split(/\s+/))
    .find(([, parent, ...command]) => Number(parent) === child.pid && command.join(' ').includes('document-child'))?.[0] ?? 0);
  const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let pid = 0;
  let own: OwnProcess | undefined;
  try {
    expect(await until(() => instance()?.pid === child.pid, START)).toBe(true);
    void fetch(`http://127.0.0.1:${instance()!.port}/api/mind/files`, {
      method: 'POST', headers: { 'x-lumen-token': readFileSync(tokenPath(home), 'utf8').trim(), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'tides.xlsx', data: endless().toString('base64') }),
    }).catch(() => {});
    expect(await until(() => pid = reader(), 20_000)).toBe(true);
    own = recorded(pid);
    // Long enough to be in the middle of the document.
    await Bun.sleep(1_500);
    expect(runs(pid)).toBe(true);
    child.kill(signal);
    await child.exited;
    expect(await until(() => !runs(pid), 5_000)).toBe(true);
  } finally {
    await end(child);
    if (own) signalOwn(own, 'SIGKILL');
    cleanup();
  }
}, 2 * START);

test('PDF, Word and web files that are not what they say are refused, and give nothing of Lumen away', async () => {
  for (const type of ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', XLSX]) {
    await expect(extractDocument(Buffer.from('not a document'), type)).rejects.toMatchObject({ code: 'data_file_invalid' });
  }
  expect(await extractDocument(Buffer.from('<title>Tides</title><body>High at noon</body>'), 'text/html')).toMatchObject({ title: 'Tides', text: 'High at noon' });
}, 30_000);

test('the process that reads a document gets none of the keys or settings Lumen was started with', async () => {
  const spawn = spyOn(Bun, 'spawn');
  process.env.SAMPLE_API_KEY = 'sample-secret-value';
  try {
    expect((await extractDocument(workbook('A1:A9'), XLSX)).text).toContain('7');
    const [command, options] = spawn.mock.calls[0] as unknown as [string[], { env: Record<string, string> }];
    expect(Object.keys(options.env).filter((name) => !['TMPDIR', 'TEMP', 'TMP', 'SystemRoot'].includes(name))).toEqual([]);
    // Bun itself, the file with the reader, the kind of document, the limits, and Lumen's process number.
    expect(command.slice(2)).toEqual([XLSX, String(READ_LIMITS.ms), String(READ_LIMITS.bytes), String(process.pid)]);
    expect(JSON.stringify([command, options.env])).not.toContain('sample-secret-value');
  } finally {
    delete process.env.SAMPLE_API_KEY;
    spawn.mockRestore();
  }
}, 30_000);

for (const moment of ['just before', 'while'] as const) {
  test(`a record deleted for good ${moment} its file is read leaves no hash when reading is stopped`, async () => {
    const { home, cleanup } = temporaryHome();
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-limits-')));
    const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
    const row = () => app.db.query('SELECT record_id AS id, text_hash AS hash, state, reason FROM mind_files').get() as { id: string; hash: string | null; state: string; reason: string | null };
    try {
      const path = join(folder, 'tides.xlsx');
      writeFileSync(path, workbook('A1:A9'));
      await app.mind.sources.connect([folder]);
      await app.mind.sources.scan(new AbortController().signal, () => {});
      const { id, hash } = row();
      expect(hash).toBeString();
      writeFileSync(path, endless());
      const eraser = new Eraser(home, app.store, new RawStore(home, app.store));
      const erase = () => eraser.erase(id, { token: eraser.plan(id).token, chats: [], backup: false });
      const stop = new AbortController();
      const scan = app.mind.sources.scan(stop.signal, () => { if (moment === 'just before') erase(); }).catch(() => {});
      expect(await until(() => row().reason === 'data_file_stopped', 5_000)).toBe(true);
      if (moment === 'while') erase();
      stop.abort();
      await scan;
      expect(row()).toEqual({ id, hash: null, state: 'skipped', reason: 'mind_deleted' });
    } finally {
      app.close();
      cleanup();
      rmSync(folder, { recursive: true, force: true });
    }
  }, 30_000);
}

test('a file that ended Lumen is passed over until the person tries it again, and quitting leaves no mark', async () => {
  const { home, cleanup } = temporaryHome();
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-limits-')));
  const open = () => openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  let app = open();
  const state = () => app.db.query('SELECT path, state, reason FROM mind_files ORDER BY path').all();
  try {
    const path = join(folder, 'tides.xlsx');
    writeFileSync(path, endless());
    const [source] = await app.mind.sources.connect([folder]) as [Source];
    // While it is read the row says it stopped Lumen, and the list does not show that yet.
    const pass = app.mind.run(true);
    expect(await until(() => state().length, 5_000)).toBe(true);
    expect(state()).toEqual([{ path: 'tides.xlsx', state: 'failed', reason: 'data_file_stopped' }]);
    expect(app.mind.sources.list()[0]!.files.failed).toBe(0);
    expect(app.mind.sources.files(source.id, null)).toEqual([]);
    app.mind.configure({ running: false });
    await pass;
    expect(state()).toEqual([]);

    // What is left when Lumen ended while it read the file.
    writeFileSync(path, workbook('A1:A9'));
    const { size, mtimeMs } = statSync(path);
    app.db.query("INSERT INTO mind_files (source_id, path, size, mtime, state, reason, updated_at) VALUES (?, 'tides.xlsx', ?, ?, 'failed', 'data_file_stopped', 1)").run(source.id, size, Math.trunc(mtimeMs));
    app.close();
    app = open();
    await app.mind.run(true);
    expect(app.mind.status().lastPass).toMatchObject({ read: 0 });
    expect(app.mind.sources.files(source.id, 'failed')).toMatchObject([{ path: 'tides.xlsx', reason: 'data_file_stopped' }]);
    app.mind.sources.retry(source.id);
    await app.mind.run(true);
    expect(state()).toEqual([{ path: 'tides.xlsx', state: 'done', reason: null }]);
  } finally {
    app.close();
    rmSync(folder, { recursive: true, force: true });
    cleanup();
  }
}, 30_000);
