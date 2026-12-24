import { afterEach, expect, test } from 'bun:test';
import { deflateSync } from 'node:zlib';
import type { Assets } from '../src/server/assets';
import { startServer } from '../src/server/server';
import { drawnSize, fewerSteps, limitMemory, listen, nextAnswer, openPdf, placesOf, reasonOf, searchable } from '../src/ui/files/pdf-core';
import { FRAME_HTML, PDF_FRAME } from '../src/ui/files/pdf-frame';
import { PDF_LIMITS, PDF_WORKER } from '../src/ui/files/pdf-limits';
import { PdfFailure, PdfReader } from '../src/ui/files/pdf-reader';
import { limitValues, tooMany } from '../src/ui/files/pdf-values';
import { trueType, typeOne, withFont } from './font-files';
import { busyPdf, packed, pdfFile, says, stream } from './pdf-files';

const after: (() => unknown)[] = [];
afterEach(async () => { while (after.length) await after.pop()!(); });

async function open(bytes: Uint8Array) {
  const pdf = await openPdf(new Uint8Array(bytes));
  after.push(pdf.close);
  return pdf;
}
const refused = (bytes: Uint8Array) => open(bytes).then(async (pdf) => { await pdf.sizes(); await pdf.find(1, 'a'); return 'opened'; }).catch(reasonOf);

test('a PDF opens with the size of each page, and words are found where they stand', async () => {
  const pdf = await open(pdfFile({ pages: [says('One oven, three trays'), says('Two years of service'), says('The OVEN again')] }));
  expect(pdf.total).toBe(3);
  expect(await pdf.sizes()).toEqual(Array(3).fill({ width: 612, height: 792 }));
  const [[box]] = await pdf.find(1, 'oven') as [[{ left: number; top: number; width: number; height: number }]];
  expect(box.left).toBeGreaterThan(72 / 612);
  expect(box.left).toBeLessThan(0.3);
  expect(box.top).toBeCloseTo((792 - 712.6) / 792, 2);
  expect(box.width).toBeGreaterThan(0.02);
  expect(await pdf.find(2, 'oven')).toEqual([]);
  expect(await pdf.find(3, 'oven')).toHaveLength(1);
  await expect(pdf.find(4, 'oven')).rejects.toThrow('No such page');
});

test('a word is marked where it stands on a page that is turned, too', async () => {
  const pdf = await open(pdfFile({ page: '/Rotate 90' }));
  expect(await pdf.sizes()).toEqual([{ width: 792, height: 612 }]);
  const [[box]] = await pdf.find(1, 'hello') as [[{ left: number; top: number; width: number; height: number }]];
  // Written upwards from the lower left, so it now runs down the right side.
  expect(box.left).toBeCloseTo(697 / 792, 1);
  expect(box.top).toBeCloseTo(72 / 612, 2);
  expect(box.height * 612).toBeGreaterThan(box.width * 792);
});

test('search does not mind accents, case, or a line that breaks in the middle', () => {
  expect(searchable('Đà  Nẵng').folded).toBe('da nang');
  const box = (left: number) => ({ left, top: 0, width: 0.5, height: 0.1 });
  const pieces = [{ text: 'Lò nướng\n', box: box(0) }, { text: 'bánh mì', box: box(0.5) }];
  expect(placesOf(pieces, 'nuong banh')).toHaveLength(1);
  expect(placesOf(pieces, 'nuong banh')[0]).toHaveLength(2);
  expect(placesOf(pieces, 'NƯỚNG')[0]![0]!.left).toBeCloseTo(0.5 * 3 / 8);
  // Letters that are wider take more of the line.
  expect(placesOf([{ text: 'iiW', box: box(0) }], 'w', (text) => [...text].reduce((sum, letter) => sum + (letter === 'W' ? 8 : 1), 0))[0]![0]!.left).toBeCloseTo(0.5 * 2 / 10);
  expect(placesOf(pieces, '  ')).toEqual([]);
  expect(placesOf([{ text: 'a'.repeat(5_000), box: box(0) }], 'a')).toHaveLength(PDF_LIMITS.found);
});

test('scripts, links, forms, programs and other files in a PDF do nothing', async () => {
  const asked: string[] = [];
  const outside = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => { asked.push(url); return new Response('no'); } });
  after.push(() => outside.stop(true));
  const pdf = await open(busyPdf(`http://127.0.0.1:${outside.port}`));
  expect(await pdf.sizes()).toHaveLength(1);
  expect(await pdf.find(1, 'busy')).toHaveLength(1);
  await Bun.sleep(150);
  expect(asked).toEqual([]);
});

test('broken files are refused with a word, and one damaged page does not hide the others', async () => {
  const whole = pdfFile();
  expect(await refused(Buffer.from('%PDF-1.7\nnothing more'))).toBe('damaged');
  expect(await refused(Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.getRandomValues(new Uint8Array(4_096))]))).toBe('damaged');
  expect(await refused(whole.subarray(0, 200))).toBe('damaged');
  // The page tree leads back to itself.
  expect(await refused(pdfFile({ objects: { 2: '<< /Type /Pages /Count 9 /Kids [2 0 R] >>' } }))).not.toBe('heavy');
  const three = [says('First'), says('Second'), says('Third')];
  const pages = await open(pdfFile({ pages: three, objects: { 103: stream('/Filter /FlateDecode', Buffer.from('not packed at all')) } }));
  expect(await pages.sizes()).toHaveLength(3);
  expect(await pages.find(1, 'first')).toHaveLength(1);
  expect(await pages.find(2, 'second').catch(() => [])).toEqual([]);
  expect(await pages.find(3, 'third')).toHaveLength(1);
  // When the list of pages itself is broken, pdf.js ends there. What comes before it is still shown.
  const cut = await open(pdfFile({ pages: three, objects: { 102: '(not a page)' } }));
  expect(await cut.sizes()).toHaveLength(2);
  expect(await cut.find(1, 'first')).toHaveLength(1);
  await expect(cut.find(2, 'second')).rejects.toThrow();
});

test('a locked file says so and asks nobody', async () => {
  const locked = pdfFile({ objects: { 20: `<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${'41'.repeat(32)}> /U <${'42'.repeat(32)}> >>` }, trailer: `/Encrypt 20 0 R /ID [<${'43'.repeat(16)}> <${'43'.repeat(16)}>]` });
  expect(await refused(locked)).toBe('locked');
});

test('a stream that unpacks without end stops at the limit', async () => {
  const bomb = packed(64 * 1024 * 1024);
  expect(bomb.length).toBeLessThan(100_000);
  const file = pdfFile({ objects: { 101: stream('/Filter /FlateDecode', bomb) } });
  after.push(limitMemory(8 * 1024 * 1024));
  expect(() => new Uint8Array(9 * 1024 * 1024)).toThrow(RangeError);
  expect(() => new Float32Array(3 * 1024 * 1024)).toThrow(RangeError);
  expect(new Uint8Array([1, 2]) instanceof Uint8Array).toBe(true);
  const pdf = await open(file);
  const before = process.memoryUsage().rss;
  // pdf.js may give up on the page or go on without its text. Either way nothing that large is ever held.
  await pdf.find(1, 'a').catch(() => []);
  expect(process.memoryUsage().rss - before).toBeLessThan(120 * 1024 * 1024);
});

test('pages of any claimed size are drawn within the limits', async () => {
  for (const [width, height] of [[612, 792], [200_000, 5_000], [5_000, 200_000], [14_400, 14_400]] as const) {
    const size = drawnSize({ width, height }, 50_000);
    expect(size.width * size.height).toBeLessThanOrEqual(PDF_LIMITS.page);
    expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(PDF_LIMITS.side);
  }
  expect(drawnSize({ width: 600, height: 800 }, 300)).toEqual({ scale: 0.5, width: 300, height: 400 });
  // A mile long, or without a size at all: laid out like an ordinary page.
  for (const box of ['0 0 100000000 1', '0 0 0 0', '0 0 -5 1e30']) {
    const [size] = await (await open(pdfFile({ box }))).sizes();
    expect(size!.width / size!.height).toBeCloseTo(612 / 792, 1);
  }
});

test('a file with very many pages stops at the limit', async () => {
  const pdf = await open(pdfFile({ pages: Array.from({ length: PDF_LIMITS.pages + 20 }, (_, at) => says(`Page ${at}`)) }));
  expect(pdf.total).toBe(PDF_LIMITS.pages + 20);
  expect(await pdf.sizes()).toHaveLength(PDF_LIMITS.pages);
  await expect(pdf.find(PDF_LIMITS.pages + 1, 'page')).rejects.toThrow('No such page');
});

/** A worker that answers what `reply` says, or never. */
function fakeWorker(reply?: (request: { op: string }) => object | undefined) {
  const worker = { ended: 0, asked: [] as { op: string }[], onmessage: null as null | ((event: unknown) => void), onerror: null as null | (() => void),
    terminate() { worker.ended += 1; },
    postMessage({ id, request }: { id: number; request: { op: string } }) { worker.asked.push(request); const said = reply?.(request); if (said) queueMicrotask(() => worker.onmessage?.({ data: { id, ...said } })); } };
  return worker;
}

test('a worker that takes too long, fails or is closed is ended, and nothing waits for it', async () => {
  const slow = fakeWorker();
  const reader = new PdfReader(() => slow as unknown as Worker, 30);
  await expect(Promise.allSettled([reader.open(new ArrayBuffer(4)), reader.draw(1, 100)])).resolves.toMatchObject([{ reason: { reason: 'heavy' } }, { reason: { reason: 'heavy' } }]);
  expect(slow.ended).toBe(1);
  await expect(reader.find(1, 'a')).rejects.toBeInstanceOf(PdfFailure);
  // It never opened, so another try would end the same way.
  expect(slow.asked).toHaveLength(2);

  const good = fakeWorker(({ op }) => op === 'open' ? { value: { total: 1, sizes: [] } } : { error: 'locked' });
  const other = new PdfReader(() => good as unknown as Worker, 1_000);
  expect(await other.open(new ArrayBuffer(4))).toEqual({ total: 1, sizes: [] });
  await expect(other.find(1, 'a')).rejects.toMatchObject({ reason: 'locked' });
  expect(good.ended).toBe(0);
  other.close();
  expect(good.ended).toBe(1);

  const broken = fakeWorker();
  const third = new PdfReader(() => broken as unknown as Worker, 1_000);
  const opening = third.open(new ArrayBuffer(4));
  broken.onerror!();
  await expect(opening).rejects.toMatchObject({ reason: 'damaged' });
});

test('an answer that takes too long costs only itself: a new worker goes on with the others', async () => {
  const workers: ReturnType<typeof fakeWorker>[] = [];
  const make = () => {
    // Page 2 is never answered, and neither is what was asked after it.
    let stuck = false;
    const worker = fakeWorker((request) => { const { op, page } = request as { op: string; page?: number }; stuck ||= page === 2; return stuck ? undefined : { value: op === 'find' ? { places: [] } : op === 'draw' ? { picture: page, left: false } : { total: 3, sizes: [] } }; });
    workers.push(worker);
    return worker as unknown as Worker;
  };
  const reader = new PdfReader(make, 40);
  const bytes = new ArrayBuffer(8);
  await reader.open(bytes);
  const [bad, good] = await Promise.allSettled([reader.draw(2, 100), reader.draw(3, 100)]);
  expect(bad).toMatchObject({ status: 'rejected', reason: { reason: 'heavy' } });
  expect(good).toMatchObject({ status: 'fulfilled', value: { picture: 3 } });
  expect(workers.map(({ ended }) => ended)).toEqual([1, 0]);
  expect(bytes.byteLength).toBe(8);
  // It is not tried again, at no size.
  await expect(reader.draw(2, 300)).rejects.toMatchObject({ reason: 'heavy' });
  expect(await reader.find(1, 'a')).toEqual([]);
  expect(workers).toHaveLength(2);
  reader.close();
  expect(workers.every(({ ended }) => ended === 1)).toBe(true);
});

test('a file that breaks every worker is given up', async () => {
  let made = 0;
  const reader = new PdfReader(() => { made += 1; return fakeWorker(({ op }) => op === 'open' ? { value: { total: 9, sizes: [] } } : undefined) as unknown as Worker; }, 15);
  await reader.open(new ArrayBuffer(1));
  const all = await Promise.allSettled([1, 2, 3, 4, 5, 6].map((page) => reader.draw(page, 10)));
  expect(all.every((each) => each.status === 'rejected')).toBe(true);
  expect(made).toBe(1 + PDF_LIMITS.restarts);
});

test('a worker that makes the window too large is ended, whatever takes the memory', async () => {
  let size = 300;
  const workers: ReturnType<typeof fakeWorker>[] = [];
  const reader = new PdfReader(() => {
    const worker = fakeWorker(({ op, page }: { op: string; page?: number }) => op === 'open' ? { value: { total: 3, sizes: [] } } : page === 2 ? undefined : { value: { picture: page } });
    workers.push(worker);
    return worker as unknown as Worker;
  }, 60_000, async () => ({ used: size, left: 0, most: 5_000, apart: false }));
  await reader.open(new ArrayBuffer(8));
  const [two, three] = [reader.draw(2, 10), reader.draw(3, 10)];
  const seen = Promise.allSettled([two, three]);
  await Bun.sleep(50);
  expect(workers.map(({ ended }) => ended)).toEqual([0]);
  // Less than the limit more than before is fine.
  size += PDF_LIMITS.window;
  await Bun.sleep(300);
  expect(workers.map(({ ended }) => ended)).toEqual([0]);
  size += 1;
  await Bun.sleep(300);
  size = 300;
  expect(await seen).toMatchObject([{ status: 'rejected', reason: { reason: 'heavy' } }, { status: 'fulfilled', value: { picture: 3 } }]);
  expect(workers.map(({ ended }) => ended)).toEqual([1, 0]);
  reader.close();
});

test('a process of its own is ended at a fixed size, whatever it had before', async () => {
  let used = 1_500;
  const workers: ReturnType<typeof fakeWorker>[] = [];
  const reader = new PdfReader(() => { const worker = fakeWorker(({ op }) => op === 'open' ? { value: { total: 3, sizes: [] } } : undefined); workers.push(worker); return worker as unknown as Worker; }, 60_000, async () => ({ used, left: 0, most: 1_600, apart: true }));
  await reader.open(new ArrayBuffer(8));
  const page = reader.draw(2, 10).catch((error) => error);
  await Bun.sleep(150);
  expect(workers).toHaveLength(1);
  used = 1_601;
  await Bun.sleep(150);
  used = 100;
  expect(await page).toMatchObject({ reason: 'heavy' });
  expect(workers.map(({ ended }) => ended)).toEqual([1, 0]);
  reader.close();
});

test('an answer about memory that is empty or fails does not end the watch', async () => {
  const answers = [undefined, new Error('busy'), { used: 100, left: 0, most: 1_600, apart: true }, undefined, { used: 1_601, left: 0, most: 1_600, apart: true }];
  let asked = 0;
  const reader = new PdfReader(() => fakeWorker() as unknown as Worker, 60_000, async () => { const said = answers[Math.min(asked++, answers.length - 1)]; if (said instanceof Error) throw said; return said; });
  await expect(reader.open(new ArrayBuffer(8))).rejects.toMatchObject({ reason: 'heavy' });
  expect(asked).toBe(answers.length);
});

test('the time of a file starts when the process of an earlier one is gone, and then it counts', async () => {
  const held = (reply?: Parameters<typeof fakeWorker>[0]) => {
    let free!: () => void;
    const worker = Object.assign(fakeWorker(reply), { free: new Promise<void>((done) => { free = done; }) });
    return { worker, free: () => free() };
  };
  // It answers long after the limit, once it could begin.
  const good = held();
  const reader = new PdfReader(() => good.worker as unknown as Worker, 40);
  const opening = reader.open(new ArrayBuffer(4)).catch((error) => error);
  await Bun.sleep(150);
  expect(good.worker.ended).toBe(0);
  good.free();
  good.worker.onmessage!({ data: { id: 1, value: { total: 1, sizes: [] } } });
  expect(await opening).toEqual({ total: 1, sizes: [] });
  reader.close();

  const stuck = held();
  const slow = new PdfReader(() => stuck.worker as unknown as Worker, 40);
  const refused = slow.open(new ArrayBuffer(4)).catch((error) => error);
  stuck.free();
  expect(await refused).toMatchObject({ reason: 'heavy' });

  // Closed while it waits: nothing begins any more.
  const left = held();
  const closed = new PdfReader(() => left.worker as unknown as Worker, 20);
  const never = closed.open(new ArrayBuffer(4)).catch((error) => error);
  closed.close();
  left.free();
  expect(await never).toMatchObject({ reason: 'damaged' });
  await Bun.sleep(40);
  expect(left.worker.ended).toBe(1);
});

test('all pieces of one answer together have a limit, and the next answer starts anew', () => {
  const MB = 1024 * 1024;
  after.push(limitMemory(8 * MB, 20 * MB));
  const unpacked = globalThis.DecompressionStream;
  expect(unpacked).toBeUndefined();
  nextAnswer();
  new Uint8Array(8 * MB); new Int16Array(4 * MB);
  expect(() => new Uint8ClampedArray(5 * MB)).toThrow(RangeError);
  // A copy takes as much as what it is made from.
  const small = new Uint8Array(3 * MB);
  expect(() => new Uint8Array(small)).toThrow(RangeError);
  new Uint8Array(small.buffer);
  nextAnswer();
  expect(new Uint8Array(small)).toHaveLength(3 * MB);
});

/** Stands in for the browser's canvas, which a test does not have. It keeps how large the drawn pictures were. */
function canvases() {
  const drawn: number[] = [];
  // The browser's own memory is not what is counted.
  const Points = Uint8ClampedArray;
  const scope = globalThis as unknown as Record<string, unknown>;
  const before = ['OffscreenCanvas', 'Path2D', 'DOMMatrix'].map((name) => [name, scope[name]] as const);
  class Matrix { a = 1; b = 0; c = 0; d = 1; e = 0; f = 0; constructor(from?: number[]) { if (from) [this.a, this.b, this.c, this.d, this.e, this.f] = from as [number, number, number, number, number, number]; } invertSelf() { return this; } multiplySelf() { return this; } translate() { return this; } scale() { return this; } }
  const context = (canvas: { width: number; height: number }) => new Proxy({ canvas } as Record<string | symbol, unknown>, {
    get: (own, name) => name in own ? own[name] : name === 'getTransform' ? () => new Matrix() : name === 'measureText' ? () => ({ width: 1 }) : name === 'getLineDash' ? () => []
      : name === 'createImageData' ? (width: number, height: number) => ({ width, height, data: new Points(width * height * 4) })
      : name === 'putImageData' ? (_: unknown, _x: number, y: number) => { if (!y) drawn.push(canvas.width * canvas.height); } : () => undefined,
    set: (own, name, value) => { own[name] = value; return true; },
  });
  class Canvas {
    constructor(public width: number, public height: number) {}
    getContext() { return context(this); }
  }
  Object.assign(scope, { OffscreenCanvas: Canvas, Path2D: class { addPath() {} moveTo() {} lineTo() {} closePath() {} }, DOMMatrix: Matrix });
  after.push(() => { for (const [name, value] of before) scope[name] = value; });
  return drawn;
}
const picture = (width: number, height: number, color = false) => stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /Device${color ? 'RGB' : 'Gray'} /BitsPerComponent ${color ? 8 : 1} /Filter /FlateDecode`, packed(color ? width * height * 3 : Math.ceil(width / 8) * height, 90));
const withPictures = (all: Buffer[]) => pdfFile({ pages: [all.map((_, at) => `q 90 0 0 90 0 0 cm /I${at} Do Q`).join('\n'), says('Next')], resources: `/XObject << ${all.map((_, at) => `/I${at} ${300 + at} 0 R`).join(' ')} >>`, objects: Object.fromEntries(all.map((body, at) => [300 + at, body])) });

test('a scan with 600 dots an inch is drawn, and a picture that is too large is named', async () => {
  after.push(listen());
  const drawn = canvases();
  const scan = await open(withPictures([picture(4_960, 7_016)]));
  expect(await scan.draw(1, 800)).toMatchObject({ left: false, canvas: { width: 800 } });
  expect(drawn).toContain(4_960 * 7_016);
  const huge = await open(withPictures([picture(20_000, 20_000)]));
  expect(await huge.draw(1, 800)).toMatchObject({ left: true });
  expect(await huge.draw(2, 800)).toMatchObject({ left: false });
});

test('a page with more pictures than fit is drawn with some of them, and says so', async () => {
  after.push(listen());
  const drawn = canvases();
  after.push(limitMemory(8 * 1024 * 1024, 20 * 1024 * 1024));
  const pdf = await open(withPictures(Array.from({ length: 12 }, () => picture(1_000, 1_000, true))));
  nextAnswer();
  expect(await pdf.draw(1, 100)).toMatchObject({ left: true });
  const count = drawn.filter((size) => size === 1_000_000).length;
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(8);
  nextAnswer();
  expect(await pdf.draw(2, 100)).toMatchObject({ left: false });
});

const long = (before: string, entry: string, count: number, end: string) => Buffer.concat([Buffer.from(before), Buffer.alloc(count * entry.length, entry), Buffer.from(end)]);
const second = (content: Buffer, more: Parameters<typeof pdfFile>[0] = {}) => pdfFile({ pages: [says('First'), '', says('Third')], ...more, objects: { 103: stream('/Filter /FlateDecode', deflateSync(content)), ...more?.objects } });

test.each([
  ['dictionaries', long('BT /F1 12 Tf 72 700 Td (before) Tj [', '<<>>', 400_000, '] TJ ET')],
  ['lists', long('BT /F1 12 Tf 72 700 Td (before) Tj [', '[]', 400_000, '] TJ ET')],
  ['lists in a dictionary', long('/A <<', '/B []', 200_000, '>> DP')],
  ['one endless string', long('BT /F1 12 Tf 72 700 Td (before) Tj (', 'a', 3_000_000, ') Tj ET')],
])('a page with too much written on it stops early: %s', async (_, content) => {
  after.push(listen(), limitValues(2_000_000, 100_000));
  canvases();
  const pdf = await open(second(content));
  nextAnswer();
  expect(await pdf.draw(2, 100)).toMatchObject({ left: true });
  // It could not be read to its end, so "not found" would not be true. It is not tried again.
  for (let again = 0; again < 2; again += 1) { nextAnswer(); await expect(pdf.find(2, 'before')).rejects.toThrow(RangeError); }
  for (const page of [1, 3]) { nextAnswer(); expect(await pdf.draw(page, 100)).toMatchObject({ left: false }); }
  nextAnswer();
  expect(await pdf.find(3, 'third')).toHaveLength(1);
});

test('what a font says in a few letters is counted, and so are points of a shading and tables whose size the file names', async () => {
  after.push(listen(), limitValues(2_000_000, 100_000));
  const map = '/CIDInit /ProcSet findresource begin begincmap 1 begincodespacerange <00000000> <FFFFFFFF> endcodespacerange 1 beginbfrange <00000000> <00FFFFF0> <0041> endbfrange endcmap';
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 31 0 R >>';
  const fonts = await open(second(Buffer.from('BT /F2 12 Tf 72 700 Td (words) Tj ET'), { resources: '/Font << /F1 3 0 R /F2 30 0 R >>', objects: { 30: font, 31: stream('', Buffer.from(map)) } }));
  nextAnswer(); await fonts.find(2, 'a').catch(() => {});
  expect(tooMany()).toBe(true);
  nextAnswer();
  class Points { constructor() { Object.assign(this, { tmpCompsBuf: [] }); } readCoordinate() { return [0, 0]; } }
  const points = new Points();
  expect(() => { for (let at = 0; at <= 100_000; at += 1) points.readCoordinate(); }).toThrow(RangeError);
  nextAnswer();
  expect(Array(20_000)).toHaveLength(20_000);
  expect(() => Array(2_000_000_000)).toThrow(RangeError);
});

test.each([
  // 300 parts that each name all letters, and three million numbers.
  ['table of letters', withFont(trueType(300, 65_535), 'TrueType')], ['list of numbers', withFont(typeOne(3_000_000), 'Type1')],
])('a font whose %s is endless is left out, and the page says so', async (_, bytes) => {
  after.push(listen(), limitValues(undefined, undefined, 1_000_000));
  canvases();
  const pdf = await open(bytes);
  nextAnswer();
  expect(await pdf.draw(2, 100)).toMatchObject({ left: true });
  expect(tooMany()).toBe(true);
  for (const page of [1, 3]) { nextAnswer(); expect(await pdf.draw(page, 100)).toMatchObject({ left: false }); }
});

test('an ordinary font is drawn, and every kind of list has the limit', async () => {
  after.push(listen(), limitValues(undefined, undefined, 1_000_000));
  canvases();
  const pdf = await open(withFont(trueType(1, 200), 'TrueType'));
  nextAnswer();
  expect(await pdf.draw(2, 100)).toMatchObject({ left: false });
  expect(await pdf.find(2, 'ab')).toHaveLength(1);
  const [list, front, map, set]: [number[], number[], Map<number, number>, Set<number>] = [[], [], new Map(), new Set()];
  const some = Array.from({ length: 30_000 }, (_, at) => at);
  for (const more of [() => list.push(1), () => list.push(...some), () => front.unshift(...some), () => map.set(map.size, 1), () => set.add(set.size)]) {
    nextAnswer();
    expect(() => { for (let at = 0; at <= 1_010_000; at += 1) more(); }).toThrow(RangeError);
    expect(tooMany()).toBe(true);
  }
  nextAnswer();
  // They still do what they did.
  const plain = [1];
  expect([plain.push(2, 3), plain.push(), plain.unshift(0), plain]).toEqual([4 - 1, 3, 4, [0, 1, 2, 3]]);
  expect([new Map([[1, 2]]).set(3, 4).size, new Set([1]).add(1).add(2).size]).toEqual([2, 2]);
});

test('each part of pdf.js that is counted is known by a name that no other part sets or asks for', async () => {
  const code = await Bun.file(new URL('../node_modules/unpdf/dist/pdfjs.mjs', import.meta.url)).text();
  for (const [name, does] of [['knownCommands', 'nextChar'], ['allowStreams', 'getObj'], ['useCMap', 'mapBfRange'], ['useCMap', 'mapCidRange'], ['tmpCompsBuf', 'readCoordinate'], ['startXRefQueue', 'readXRefStream']] as const) {
    const set = [...code.matchAll(new RegExp(`this\\.${name}=(?!=)`, 'g'))];
    expect([name, set.length]).toEqual([name, 1]);
    expect(code).not.toMatch(new RegExp(`["'\`]${name}["'\`] ?in\\b`));
    // The function belongs to the same part.
    const near = code.slice(Math.max(0, set[0]!.index - 1_500), set[0]!.index + 6_000);
    expect(near).toMatch(new RegExp(`[};]${does}\\(`));
  }
});

/** A file as programs write it today: the list of its objects is packed, too. `count` is how many it names. */
function packedList(count: number, rows?: Buffer) {
  const file = Buffer.from(pdfFile());
  const start = file.lastIndexOf('xref\n', file.lastIndexOf('startxref') - 1);
  const table = file.subarray(start).toString('latin1');
  const found = new Map([...table.matchAll(/(\d+) 1\n(\d{10}) 00000 n/g)].map(([, id, at]) => [Number(id), Number(at)]));
  rows ??= Buffer.concat(Array.from({ length: count }, (_, id) => { const row = Buffer.alloc(4); const at = found.get(id); if (at) { row[0] = 1; row.writeUInt16BE(at, 1); } return row; }));
  const list = stream(`/Type /XRef /Size ${count} /W [1 2 1] /Root 1 0 R /Filter /FlateDecode`, deflateSync(rows));
  return Buffer.concat([file.subarray(0, start), Buffer.from('90 0 obj\n'), list, Buffer.from(`\nendobj\nstartxref\n${start}\n%%EOF\n`)]);
}
test('a packed list of objects is read as before, and one that names more than there can be is not built', async () => {
  after.push(listen(), limitValues(2_000_000, 100_000));
  const words: string[] = [];
  console.warn = (text) => { words.push(String(text)); };
  nextAnswer();
  const plain = await open(packedList(102));
  expect(await plain.find(1, 'hello')).toHaveLength(1);
  expect(tooMany()).toBe(false);
  // Not by searching the whole file for objects, which is for broken ones.
  expect(words.join()).not.toContain('Indexing all');
  nextAnswer();
  await open(packedList(5_000_000, Buffer.alloc(20_000_000, 1))).catch(() => {});
  expect(tooMany()).toBe(true);
});

test('ordinary pages are far from these limits, and pdf.js still has the parts that are counted', async () => {
  after.push(listen(), limitValues());
  canvases();
  const pdf = await open(pdfFile({ pages: [Array.from({ length: 2_000 }, (_, at) => says(`Line ${at}`, 72, at % 700, 4)).join('\n')] }));
  nextAnswer();
  expect(await pdf.draw(1, 100)).toMatchObject({ left: false });
  expect(await pdf.find(1, 'line 1999')).toHaveLength(1);
  expect(tooMany()).toBe(false);
  expect(Array.isArray([]) && Array(3).length === 3 && [1].map(String) instanceof Array && Array.from('ab').length === 2).toBe(true);
});

test('steps of drawing beyond the limit are not kept', async () => {
  const kept: number[] = [];
  const page = { _renderPageChunk({ fnArray }: { fnArray: unknown[] }) { kept.push(fnArray.length); } };
  const tooLong = fewerSteps(page, 5);
  for (const length of [3, 2, 1]) page._renderPageChunk({ fnArray: Array(length).fill(0), argsArray: [], lastChunk: length === 1 } as never);
  expect(kept).toEqual([3, 2, 0]);
  expect(tooLong()).toBe(true);
  // pdf.js calls it by this name. After an update this fails first.
  canvases();
  const { getDocument } = await import('../src/ui/files/pdf-library');
  const real = await (await getDocument({ data: new Uint8Array(pdfFile()), verbosity: 0 }).promise).getPage(1);
  expect(typeof (real as unknown as { _renderPageChunk: unknown })._renderPageChunk).toBe('function');
});

test('words in a font that is not in the file are said to be missing', async () => {
  after.push(listen());
  const font = '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >> >>] >>';
  const pdf = await open(pdfFile({ pages: [says('Below'), 'BT /F1 30 Tf 40 660 Td <4E2D65876587> Tj ET'], objects: { 3: font } }));
  await pdf.find(2, 'a');
  expect(pdf.text()).toBe(true);
  const plain = await open(pdfFile());
  await plain.find(1, 'a');
  expect(plain.text()).toBe(false);
});

test('the frame that reads PDFs belongs to nobody and reaches nothing, and every other file keeps the page\'s own rules', async () => {
  const assets: Assets = { '/': { body: 'page', type: 'text/html' }, [PDF_FRAME]: { body: FRAME_HTML, type: 'text/html' }, [PDF_WORKER]: { body: 'worker', type: 'text/javascript' }, '/assets/app.js': { body: 'app', type: 'text/javascript' } };
  // A token of one repeated letter would be blanked as a secret in every test file after this one.
  const server = startServer({ port: 0, token: crypto.randomUUID(), routes: [], assets });
  after.push(() => server.stop(true));
  const headers = async (path: string) => (await fetch(`http://127.0.0.1:${server.port}${path}`)).headers;
  const rules = async (path: string) => (await headers(path)).get('content-security-policy')!;
  const frame = await rules(PDF_FRAME);
  expect(frame).toMatch(/^sandbox allow-scripts; default-src 'none'; script-src 'sha256-[A-Za-z0-9+/]{43}='; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'$/);
  expect(frame).toContain(new Bun.CryptoHasher('sha256').update(FRAME_HTML.slice(FRAME_HTML.indexOf('<script>') + '<script>'.length, FRAME_HTML.lastIndexOf('</script>'))).digest('base64'));
  expect((await headers(PDF_FRAME)).get('x-frame-options')).toBe('SAMEORIGIN');
  const page = await rules('/');
  expect(page).toContain("connect-src 'self'; img-src 'self' data:;");
  expect(page).toContain("frame-src 'self';");
  expect(page).toEndWith("frame-ancestors 'none'");
  for (const path of ['/assets/app.js', PDF_WORKER]) expect(await rules(path)).toBe(page);
  expect((await headers('/')).get('x-frame-options')).toBe('DENY');
});
