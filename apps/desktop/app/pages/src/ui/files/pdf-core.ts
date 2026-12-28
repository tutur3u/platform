import { normalized } from '../../domain/unicode';
import { PDF_LIMITS, type PageSize, type Place } from './pdf-limits';
import { allMet, forgot, muchRead, nextValues, tooMany } from './pdf-values';

let taken = 0;
/** What was taken for the last answer does not count for the next one. */
export const nextAnswer = () => { taken = 0; nextValues(); };

/**
 * No piece of a file may take more memory than `piece`, and all of one answer together no more than `answer`. pdf.js grows
 * its buffers by asking for a new one of twice the size, so this ends a file that never stops unpacking, and a page with
 * more pictures than fit. A picture that gets no memory is left out, and the page goes on. Runs before pdf.js is loaded,
 * and only in a process or worker that reads nothing else.
 */
export function limitMemory(piece: number = PDF_LIMITS.piece, answer: number = PDF_LIMITS.answer) {
  const scope = globalThis as unknown as Record<string, new (...args: unknown[]) => { BYTES_PER_ELEMENT: number }>;
  const before: [string, unknown][] = ['ArrayBuffer', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array'].map((name) => {
    const real = scope[name]!;
    const each = (real as unknown as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT ?? 1;
    scope[name] = new Proxy(real, {
      construct(target, args, made) {
        const [first] = args as [unknown];
        // A number asks for room. Another array is copied, and a buffer is only looked at.
        const bytes = (typeof first === 'number' ? first : ArrayBuffer.isView(first) ? (first as unknown as ArrayLike<number>).length : 0) * each;
        if (bytes > 4_096) {
          if (bytes > piece || taken + bytes > answer) throw new RangeError('This file needs too much memory');
          taken += bytes;
        }
        return Reflect.construct(target, args, made === scope[name] ? target : made);
      },
    });
    return [name, real];
  });
  // The browser's own unpacker counts nothing. Without it pdf.js unpacks by itself, into the arrays above.
  before.push(['DecompressionStream', scope.DecompressionStream]);
  scope.DecompressionStream = undefined as never;
  return () => { taken = 0; for (const [name, real] of before) scope[name] = real as never; };
}

/** pdf.js goes on without what it cannot read, and says so only on the console. Its words stay here. */
let heard: (words: string) => void = () => {};
export function listen() {
  const { warn } = console;
  console.warn = (words) => heard(String(words));
  return () => { console.warn = warn; };
}
const LEFT = /Image exceeded|Unable to decode|ignoring XObject|Cannot compile/;
const NO_FONT = /translateFont failed|font loading/;

/** Lower case and without accents, with the place of each letter in the text it came from. */
export function searchable(text: string) {
  let folded = '';
  const from: number[] = [];
  for (let at = 0; at < text.length;) {
    const letter = String.fromCodePoint(text.codePointAt(at)!);
    const plain = /\s/.test(letter) ? (folded.endsWith(' ') ? '' : ' ') : normalized(letter.toLowerCase(), 'NFKD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
    folded += plain;
    for (let index = 0; index < plain.length; index += 1) from.push(at);
    at += letter.length;
  }
  return { folded, from };
}

/** The part of a page that a letter range of its pieces covers. A place has one box for each line it runs over. */
export interface Piece { text: string; box: Place }
const byCount = ({ length }: string) => length;
export function placesOf(pieces: readonly Piece[], query: string, letters: (text: string) => number = byCount): Place[][] {
  const wanted = searchable(query.trim()).folded;
  if (!wanted) return [];
  const starts: number[] = [];
  let whole = '';
  for (const { text } of pieces) { starts.push(whole.length); whole += text; }
  const { folded, from } = searchable(whole);
  const places: Place[][] = [];
  for (let at = folded.indexOf(wanted); at >= 0 && places.length < PDF_LIMITS.found; at = folded.indexOf(wanted, at + wanted.length)) {
    const [first, last] = [from[at]!, from[at + wanted.length - 1]!];
    places.push(pieces.flatMap(({ text, box }, index) => {
      const start = starts[index]!;
      if (!text.trim() || first >= start + text.length || last < start) return [];
      const line = text.replace(/\n$/, '');
      const wide = line.length > 2_000 ? byCount : letters;
      const all = wide(line) || 1;
      const [a, b] = [wide(line.slice(0, Math.max(0, first - start))) / all, wide(line.slice(0, last + 1 - start)) / all];
      return [{ ...box, left: box.left + a * box.width, width: (b - a) * box.width }];
    }));
  }
  return places.filter((boxes) => boxes.length);
}

/** How large a page is drawn for a box of this width: never more than the limits, whatever the page claims. */
export function drawnSize({ width, height }: PageSize, wanted: number) {
  const scale = Math.min(Math.max(1, wanted) / width, PDF_LIMITS.side / width, PDF_LIMITS.side / height, Math.sqrt(PDF_LIMITS.page / (width * height)));
  return { scale, width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

/** A sheet that a picture is put on before it goes to the page is as large as the picture. */
const fits = (width: number, height: number) => width > 0 && height > 0 && width * height <= PDF_LIMITS.picture;
const nowhere = () => { throw new Error('A file asks for nothing from outside'); };
/** pdf.js would ask the page for these, and there is none. Colour filters are left out. */
class Filters {
  addFilter() { return 'none'; } addHCMFilter() { return 'none'; } addAlphaFilter() { return 'none'; } addLuminosityFilter() { return 'none'; } addHighlightHCMFilter() { return 'none'; } addKnockoutFilter() { return 'none'; } addSelectionHCMFilter() { return 'none'; } addSelectionFilter() { return 'none'; }
  createSelectionStyle() { return 'none'; } destroy() {}
}
class Files { fetch = nowhere }
interface Drawing { canvas: OffscreenCanvas | null; context: OffscreenCanvasRenderingContext2D | null }
class Canvases {
  create(width: number, height: number): Drawing {
    // Patterns, masks and groups of a page each get one of these.
    if (!fits(width, height)) throw new RangeError('This file needs too much memory');
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(drawing: Drawing, width: number, height: number) {
    if (!drawing.canvas || !fits(width, height)) throw new RangeError('This file needs too much memory');
    drawing.canvas.width = width; drawing.canvas.height = height;
  }
  /** The page itself: nothing shines through it. */
  getNoAlphaContext(canvas: OffscreenCanvas) { return canvas.getContext('2d', { alpha: false }); }
  destroy(drawing: Drawing) {
    if (drawing.canvas) drawing.canvas.width = drawing.canvas.height = 0;
    drawing.canvas = drawing.context = null;
  }
}

/** Nothing here reads an address, runs a script or follows a link of the file. */
const OPTIONS = {
  // Letters are drawn as shapes, so no font of the file is given to the browser.
  disableFontFace: true, useSystemFonts: false, enableXfa: false, useWasm: false, useWorkerFetch: false,
  disableAutoFetch: true, disableStream: true, disableRange: true, isOffscreenCanvasSupported: false, isImageDecoderSupported: false,
  maxImageSize: PDF_LIMITS.picture, canvasMaxAreaInBytes: PDF_LIMITS.picture * 4, verbosity: 1,
  CanvasFactory: Canvases, FilterFactory: Filters, BinaryDataFactory: Files,
} as const;

/** Where a piece of text stands on its page, in parts of the page's width and height. Text and page may both be turned. */
function boxOf({ transform, width, height }: { transform: number[]; width: number; height: number }, view: { transform: number[]; width: number; height: number }): Place {
  const [a, b, c, d, x, y] = transform as [number, number, number, number, number, number];
  const [long, tall] = [Math.hypot(a, b) || 1, Math.hypot(c, d) || 1];
  const [va, vb, vc, vd, ve, vf] = view.transform as [number, number, number, number, number, number];
  const rise = Math.hypot(c, d) || height;
  const corners = [[0, -0.2], [width, -0.2], [0, 0.9], [width, 0.9]].map(([along, up]) => {
    const [px, py] = [x + (a / long) * along! + (c / tall) * up! * rise, y + (b / long) * along! + (d / tall) * up! * rise];
    return [(va * px + vc * py + ve) / view.width, (vb * px + vd * py + vf) / view.height] as const;
  });
  const [xs, ys] = [corners.map(([left]) => left), corners.map(([, top]) => top)];
  return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** The file says how wide a whole piece of text is, not each letter. In most fonts the letters share it about as they do in this one. */
function letterWidths() {
  const pen = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  if (!pen) return undefined;
  pen.font = '100px Helvetica, Arial, sans-serif';
  return (text: string) => pen.measureText(text).width;
}

/** What comes after the most steps is let go as soon as it is read. pdf.js has no limit for it, so its own collector is held. */
export function fewerSteps(page: object, most: number = PDF_LIMITS.steps) {
  type Chunk = { fnArray: unknown[]; argsArray: unknown[] };
  const own = page as { _renderPageChunk: (chunk: Chunk, state: unknown) => void };
  const collect = own._renderPageChunk;
  let steps = 0;
  own._renderPageChunk = (chunk, state) => {
    steps += chunk.fnArray.length;
    collect.call(page, steps > most ? { ...chunk, fnArray: [], argsArray: [] } : chunk, state);
  };
  return () => { own._renderPageChunk = collect; return steps > most; };
}

/** Opens a PDF. Needs no page, so it runs in the worker and in a test. */
export async function openPdf(bytes: Uint8Array) {
  const { getDocument, registerImageDecoders } = await import('./pdf-library');
  registerImageDecoders();
  const task = getDocument({ ...OPTIONS, data: bytes } as unknown as Parameters<typeof getDocument>[0]);
  // A locked file waits for a password that nobody is asked for.
  const locked = new Promise<never>((_, reject) => { task.onPassword = () => reject(Object.assign(new Error('locked'), { name: 'PasswordException' })); });
  const pdf = await Promise.race([task.promise, locked]);
  if (!allMet()) throw new Error('pdf.js has changed');
  const pieces = new Map<number, Piece[]>();
  let kept = 0;
  /** Pages with too much on them to search. */
  const heavy = new Set<number>();
  const forget = async () => {
    if (!muchRead()) return;
    // It refuses while something is still drawn, and then the next answer tries again.
    await pdf.cleanup().then(forgot, () => {});
  };
  let [left, text] = [false, false];
  heard = (words) => { left ||= LEFT.test(words); text ||= NO_FONT.test(words); };
  const wide = letterWidths();
  const pageAt = (page: number) => {
    if (!Number.isInteger(page) || page < 1 || page > Math.min(pdf.numPages, PDF_LIMITS.pages)) throw new RangeError('No such page');
    return pdf.getPage(page);
  };
  return {
    total: pdf.numPages,
    /** Whether words are missing, as far as pages were drawn or searched. */
    text: () => text,
    async sizes(): Promise<PageSize[]> {
      const sizes: PageSize[] = [];
      for (let page = 1; page <= Math.min(pdf.numPages, PDF_LIMITS.pages); page += 1) {
        // One damaged page must not hide the others.
        const size = await pageAt(page).then((found) => found.getViewport({ scale: 1 }), () => undefined);
        const [width, height] = [size?.width ?? 0, size?.height ?? 0];
        // A page a mile long would leave nothing to look at.
        const fine = width >= 1 && height >= 1 && Math.max(width / height, height / width) <= 50 && width < 1e6 && height < 1e6;
        sizes.push(fine ? { width, height } : { width: 612, height: 792 });
      }
      return sizes;
    },
    async draw(page: number, wanted: number) {
      const found = await pageAt(page);
      const { scale, width, height } = drawnSize(found.getViewport({ scale: 1 }), wanted);
      const canvas = new OffscreenCanvas(width, height);
      left = false;
      const tooLong = fewerSteps(found);
      try {
        // 1: comments and filled fields are drawn as they look. None of them can be pressed.
        await found.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport: found.getViewport({ scale }), background: '#ffffff', annotationMode: 1 }).promise;
      } finally {
        found.cleanup();
      }
      const some = left || tooLong() || tooMany();
      await forget();
      return { canvas, left: some };
    },
    async find(page: number, query: string) {
      let known = pieces.get(page);
      if (heavy.has(page)) throw new RangeError('This page has too much on it');
      if (!known) {
        const found = await pageAt(page);
        const view = found.getViewport({ scale: 1 });
        const { items } = await found.getTextContent();
        known = [];
        let length = 0;
        for (const item of items) {
          if (!('str' in item) || length > PDF_LIMITS.text) continue;
          const text = item.str + (item.hasEOL ? '\n' : '');
          length += text.length;
          known.push({ text, box: boxOf(item, view) });
        }
        found.cleanup();
        const some = tooMany();
        await forget();
        // Then "not found" would not be true.
        if (some) { heavy.add(page); throw new RangeError('This page has too much on it'); }
        if (kept + known.length > PDF_LIMITS.pieces) { pieces.clear(); kept = 0; }
        pieces.set(page, known);
        kept += known.length;
      }
      return placesOf(known, query, wide);
    },
    close: () => task.destroy(),
  };
}
export type Pdf = Awaited<ReturnType<typeof openPdf>>;

/** Why a file did not open, in a word the page can show. What pdf.js says about it stays here. */
export function reasonOf(error: unknown) {
  const { name, message } = error as Error;
  if (name === 'PasswordException') return 'locked' as const;
  return error instanceof RangeError || /memory|allocation|too large|invalid (typed )?array length/i.test(message ?? '') ? 'heavy' as const : 'damaged' as const;
}
