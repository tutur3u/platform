import { afterEach, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLOSED, run } from '../src/data/picture-run';
import { wholePicture } from '../src/data/picture-whole';
import { howRead, layOut, pageWords, pictureReader, pictureWords, SEE_LIMITS, type Seen, withLeft, withoutNotes } from '../src/data/picture-words';
import { extractDocument, inTurn } from '../src/data/text-extract';
import { fileText } from '../src/mind/picture-files';
import { pdfFile, says } from './pdf-files';
import { png } from './picture-files';
import { note, readers, scan, sheet, watchReaders } from './scan-files';

const mac = test.skipIf(pictureReader() !== 'Apple Vision');
const unix = test.skipIf(process.platform === 'win32');
const folders: string[] = [];
const folder = () => { const made = mkdtempSync(join(tmpdir(), 'lumen-pictures-')); folders.push(made); return made; };
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }); });

test('pieces beside each other share a line, columns of running text do not, and unsure ones are marked', () => {
  const long = 'a column of running text that goes on for a while';
  const seen: Seen[] = [['Amount', 1, 0.6, 0.1, 0.1, 0.02], ['Lot', 1, 0.1, 0.101, 0.1, 0.02], ['PA-22?1', 0.3, 0.1, 0.2, 0.1, 0.02], [long, 1, 0.1, 0.3, 0.38, 0.02], [long, 1, 0.52, 0.3, 0.38, 0.02]];
  expect(layOut(seen)).toEqual(['Lot\tAmount', 'PA-22?1 [?]', long, long]);
});

test('what Lumen wrote into a text does not count as what the text is about', () => {
  expect(withoutNotes('(Page 2: text read from the picture on this Mac. [?] marks what is uncertain.)\nHarbour [?]\n(Harbour)')).toBe('\nHarbour\n(Harbour)');
  expect(withoutNotes('(Chữ đọc từ hình trên máy Mac này.)\nBến cảng')).toBe('\nBến cảng');
});

test('a picture that is damaged or far too large is refused before any program sees it', async () => {
  if (!pictureReader()) return;
  await expect(pictureWords(Buffer.from('not a picture'))).rejects.toMatchObject({ code: 'data_file_invalid' });
  await expect(pictureWords(png(12_000, 12_000))).rejects.toMatchObject({ code: 'data_file_heavy' });
});

mac('a picture is read with its accents, and the text says where it comes from', async () => {
  const text = await pictureWords(note, 'en');
  expect(text).toStartWith('(Text read from the picture on this Mac.');
  for (const words of ['Trịnh Đức Thuận', 'Nguyễn Thị Quỳnh Hương', '250.000 đồng', 'khử khuẩn', 'ward office by Friday']) expect(text!.normalize('NFC')).toContain(words);
  expect(await pictureWords(note, 'vi')).toStartWith('(Chữ đọc từ hình trên máy Mac này.');
  expect(await pictureWords(png(400, 300))).toBe('');
  // Where macOS has prepared nothing yet, this one waits for it.
}, 240_000);

mac('a key that stands in a picture or on a scanned page is left out', async () => {
  const key = `sk-ant-api03-${'Ab3dEf6hIj9kLm2nOp5q'.repeat(2)}`;
  const line = JSON.stringify({ page: 1, lines: [['Harbour office', 1, 0.1, 0.1, 0.3, 0.02], [key, 1, 0.1, 0.2, 0.6, 0.02]] });
  const spawn = Bun.spawn;
  const spy = spyOn(Bun, 'spawn').mockImplementation(((command: string[], options: object) => spawn(Array.isArray(command) && command.includes('/usr/bin/osascript') ? ['/bin/echo', line] : command, options)) as never);
  try {
    const read = [await pictureWords(note, 'en'), (await pageWords(scan([sheet]), [''], [1], 'en')).text];
    for (const text of read) { expect(text).toEndWith('Harbour office\n[redacted]'); expect(text).not.toContain(key); }
  } finally { spy.mockRestore(); }
}, 60_000);

mac('only the pages of a PDF without text of their own are read as pictures', async () => {
  const typed = says('The harbour opens at seven in the morning');
  const { text, looked } = await extractDocument(scan([typed, sheet, '']), 'application/pdf');
  expect(looked).toBe(true);
  expect(text).toStartWith('The harbour opens at seven in the morning\n\n(Page 2: text read from the picture on this Mac.');
  expect(text.normalize('NFC')).toContain('Phạm Khuyến');
  expect(text).not.toContain('Page 3');
  expect((await extractDocument(scan([typed]), 'application/pdf')).looked).toBeUndefined();
}, 60_000);

mac('what is typed on a scanned page stays letter for letter, and what was read stands below it', async () => {
  const label = 'No. 0713-B / I1l0O';
  const { text } = await extractDocument(scan([says('Lot I1l0O-5'), `${sheet} ${says(label, 72, 100)}`]), 'application/pdf');
  expect(text).toStartWith('Lot I1l0O-5\n(Page 1: text read from');
  expect(text).toContain(`${label}\n(Page 2: text read from`);
  expect(text.normalize('NFC')).toContain('Phạm Khuyến');
}, 60_000);

mac('a page that cannot be read leaves the others, and reading ends when it is stopped', async () => {
  const file = scan([sheet, sheet]);
  const typed = ['A page with words of its own', ''];
  const some = await pageWords(file, typed, [9, 2]);
  expect(some.text.normalize('NFC')).toContain('Phạm Khuyến');
  expect(some).toMatchObject({ left: [9], late: false });
  expect(await pageWords(Buffer.from('%PDF-damaged'), typed, [2])).toMatchObject({ text: typed.join('\n\n'), left: [2] });
  await expect(pictureWords(note, 'en', AbortSignal.timeout(50))).rejects.toMatchObject({ name: 'TimeoutError' });
}, 60_000);

mac('too little time is not held against a file, and every read keeps to its memory, however short it is', async () => {
  await expect(pictureWords(note, 'en', undefined, { ...SEE_LIMITS, ms: 1 })).rejects.toMatchObject({ code: 'data_media_late' });
  await expect(pageWords(scan([sheet, sheet]), ['', ''], [1, 2], 'en', undefined, { ...SEE_LIMITS, ms: 1 })).rejects.toMatchObject({ code: 'data_media_late' });
  for (let time = 0; time < 5; time += 1) await expect(pictureWords(note, 'en', undefined, { ...SEE_LIMITS, bytes: 1_024 })).rejects.toMatchObject({ code: 'data_file_heavy' });
}, 60_000);

unix('a program that is over before anybody could look at its memory is measured all the same', async () => {
  // In a process of its own: what this one has used by now depends on the tests before.
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'picture-memory.ts')], { stdout: 'pipe', stderr: 'pipe', timeout: 50_000 });
  const [out, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const line = out.split('\n').find((item) => item.startsWith('RESULT '));
  if (!line) throw new Error(`Nothing came back: ${out.slice(-1_000)} ${wrong.slice(-2_000)}`);
  const told = JSON.parse(line.slice(7));
  const fits = { output: 'done', failed: false };
  expect(told.small).toEqual(fits);
  expect(told.large).toEqual(Array(3).fill(expect.objectContaining({ output: '', ended: 'memory' })));
  // Lumen itself has used more than the program may. That is not held against a small one, and one that uses too much is still ended.
  expect(told.held).toBeGreaterThan(told.limit);
  expect(told.smallAfter).toEqual(fits);
  expect(told.largeAfter).toMatchObject({ output: '', ended: 'memory' });
}, 60_000);

unix('the programs get none of the keys or settings Lumen was started with', async () => {
  process.env.LUMEN_TEST_SECRET = 'invented';
  try {
    const { output } = await run(['/usr/bin/env'], new Uint8Array(), undefined, { ms: 10_000, bytes: 2 ** 31 });
    expect(output).toContain('PATH=');
    expect(output.split('\n').filter(Boolean).map((line) => line.split('=')[0]!).filter((name) => !['PATH', 'TMPDIR', 'TEMP', 'TMP', 'TESSDATA_PREFIX', 'CFFIXED_USER_HOME'].includes(name) && !name.startsWith('__CF'))).toEqual([]);
  } finally { delete process.env.LUMEN_TEST_SECRET; }
});

test('the pages left out are named first, those after the last page that was read too', async () => {
  const long = pdfFile({ pages: Array.from({ length: 205 }, (_, at) => says(`Page ${at + 1} of the long harbour report`)) });
  expect((await extractDocument(long, 'application/pdf')).text).toStartWith('(Pages not read completely: 201-205.)\n\nPage 1 of');
  expect(withLeft('Words', [7, 3, 8, 9], 'vi')).toBe('(Các trang chưa đọc được đầy đủ: 3, 7-9.)\n\nWords');
  expect(withoutNotes(withLeft('Words', [3]))).toBe('\n\nWords');
  expect(howRead(withLeft('Words', [3, 4], 'vi'))).toContain('pages 3-4 of the file');
}, 60_000);

mac('a PDF is seen only up to its limits of pages and of time', async () => {
  const pages = Array<string>(12).fill('');
  const bare = pages.map((_, at) => at + 1);
  const file = scan(Array<string>(12).fill(sheet));
  expect((await pageWords(file, pages, bare, 'en', undefined, { ...SEE_LIMITS, pages: 2 })).left).toEqual(bare.slice(2));
  const { left, late } = await pageWords(file, pages, bare, 'en', undefined, { ...SEE_LIMITS, together: 1, all: 1 });
  expect(late).toBe(true);
  expect(left.length).toBeGreaterThan(5);
  expect(SEE_LIMITS).toMatchObject({ pages: 60, all: 240_000 });
}, 60_000);

test('a picture whose end is missing is told from a whole one', () => {
  expect(wholePicture(note)).toBe(true);
  for (const part of [0.3, 0.8, 0.99]) expect(wholePicture(note.subarray(0, Math.floor(note.length * part)))).toBe(false);
  // The small copy in its head ends, the picture itself does not.
  const small = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 6, 1, 2, 0xff, 0xd9]), note.subarray(2, 30_000)]);
  expect(wholePicture(small)).toBe(false);
  const whole = png(40, 30);
  expect([wholePicture(whole), wholePicture(whole.subarray(0, -12))]).toEqual([true, false]);
  const riff = Buffer.from('RIFF\x14\0\0\0WEBPVP8 ........', 'latin1');
  expect([riff.length, wholePicture(Buffer.concat([riff, Buffer.alloc(8)])), wholePicture(riff.subarray(0, 20))]).toEqual([24, true, false]);
});

mac('a half damaged picture says that words can be missing', async () => {
  const text = await pictureWords(note.subarray(0, Math.floor(note.length * 0.6)), 'en');
  expect(text!.split('\n')[1]).toStartWith('(This picture is damaged and its end is missing');
  expect(howRead(text!)).toContain('the end of this picture is missing');
  expect(await pictureWords(note, 'en')).not.toContain('is damaged');
}, 60_000);

mac('only two files are read at once, whoever asks', async () => {
  await fileText('a.jpg', 'media', note, { on: true, later: false });
  let most = 0, over = false;
  const watch = (async () => { while (!over) { most = Math.max(most, (await readers()).filter(({ parent }) => parent === process.pid).length); await Bun.sleep(20); } })();
  await Promise.all(Array.from({ length: 6 }, () => fileText('a.jpg', 'media', note, { on: true, later: false })));
  over = true;
  await watch;
  expect(most).toBeGreaterThan(0);
  expect(most).toBeLessThanOrEqual(2);
}, 60_000);

test('work waits until few enough files are read', async () => {
  let now = 0, most = 0;
  await Promise.all(Array.from({ length: 8 }, () => inTurn(async () => { most = Math.max(most, now += 1); await Bun.sleep(5); now -= 1; })));
  expect(most).toBe(2);
});

mac('the reader ends when Lumen is gone', async () => {
  const out = join(folder(), 'pages');
  // It writes to a file. Into a pipe that nobody reads any more it could not go on anyway.
  const child = Bun.spawn([process.execPath, '-e', `const { VISION_SCRIPT } = await import('./src/data/vision-script.ts'); const { scan, sheet } = await import('./test/scan-files.ts');
    await Bun.spawn(['/usr/bin/osascript', '-l', 'JavaScript', '-e', VISION_SCRIPT, 'pdf', '1200', Array(400).fill(1).join(',')], { stdin: scan([sheet]), stdout: Bun.file(process.argv.at(-1)), stderr: 'ignore' }).exited;`, out], { cwd: join(import.meta.dir, '..'), stdout: 'ignore', stderr: 'ignore' });
  const size = () => existsSync(out) ? Bun.file(out).size : 0;
  for (let tries = 0; tries < 1_800 && !size(); tries += 1) await Bun.sleep(50);
  const mine = (await readers()).find(({ parent }) => parent === child.pid)?.pid;
  child.kill('SIGKILL');
  await child.exited;
  expect([size() > 0, mine]).toEqual([true, expect.any(Number)]);
  let there = true;
  for (let tries = 0; tries < 40 && there; tries += 1) { await Bun.sleep(100); there = (await readers()).some(({ pid }) => pid === mine); }
  if (there) process.kill(mine!, 'SIGKILL');
  expect(there).toBe(false);
}, 150_000);

mac('behind its wall the reader writes no file, starts no program and reaches no network', async () => {
  const home = folder();
  let asked = 0;
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { asked += 1; return new Response('reached'); } });
  const script = `ObjC.import('Foundation'); function run(given) {
    $('x').writeToFileAtomicallyEncodingError(given[0], false, 4, $());
    const page = $.NSString.stringWithContentsOfURLEncodingError($.NSURL.URLWithString(given[1]), 4, $());
    let started = 'no'; try { started = Application.currentApplication(); started.includeStandardAdditions = true; started = started.doShellScript('/bin/echo started'); } catch (error) { started = 'no'; }
    return [ObjC.unwrap(page) || 'no', started].join(' ');
  }`;
  const tries = (name: string, wall: string[]) => run([...wall, '/usr/bin/osascript', '-l', 'JavaScript', '-e', script, join(home, name), `http://127.0.0.1:${server.port}/`], new Uint8Array(), undefined, { ms: 20_000, bytes: 2 ** 31 });
  try {
    // Without the wall all of it works, so the test can tell.
    expect((await tries('open', [])).output.trim()).toBe('reached started');
    expect([existsSync(join(home, 'open')), asked]).toEqual([true, 1]);
    expect((await tries('closed', ['/usr/bin/sandbox-exec', '-p', CLOSED])).output.trim()).toBe('no no');
    expect([existsSync(join(home, 'closed')), asked]).toEqual([false, 1]);
  } finally { void server.stop(true); }
}, 60_000);

mac('the first read after macOS is new does not count its long start against a file', async () => {
  // An empty folder stands for the one where macOS keeps what it prepared. On macOS 27 this takes about a minute.
  const child = Bun.spawn([process.execPath, '-e', `const { pictureWords, SEE_LIMITS } = await import('./src/data/picture-words.ts'); const { note } = await import('./test/scan-files.ts');
    console.log((await pictureWords(note, 'en', undefined, { ...SEE_LIMITS, ms: 15_000 })).normalize('NFC').includes('Nguyễn Thị Quỳnh Hương'));`], { cwd: join(import.meta.dir, '..'), env: { ...process.env, CFFIXED_USER_HOME: folder() }, stdout: 'pipe', stderr: 'pipe' });
  const watch = watchReaders(child.pid);
  expect([await new Response(child.stdout).text(), await new Response(child.stderr).text()]).toEqual(['true\n', '']);
  // Lumen's own picture went first, and only then the file. macOS 27 has to keep what it prepares, so there it takes three goes.
  const sides = await watch.stop();
  expect(sides.at(-1)).toBe('3000');
  expect([['1000'], ['1000', '1000', '1000']]).toContainEqual(sides.slice(0, -1));
}, 240_000);
