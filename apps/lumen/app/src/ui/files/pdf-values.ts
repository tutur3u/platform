import { PDF_LIMITS } from './pdf-limits';

let [letters, values, entries, past, over] = [0, 0, 0, 0, false];
/** Starts to count for the next answer. */
export const nextValues = () => { past += letters + values * 8; letters = values = entries = 0; over = false; };
/** Whether something was left out of this answer. */
export const tooMany = () => over;
/** pdf.js remembers names and maps of all pages it has read. After this much it should forget them. */
export const muchRead = () => past + letters + values * 8 > PDF_LIMITS.letters;
export const forgot = () => { past = 0; };

type Kind = Record<string, (...given: never[]) => unknown>;
const everything = Object.prototype as unknown as Record<string, unknown>;

/**
 * Counts what pdf.js builds out of what is written in a file, and stops it before it is too much: a small file can unpack
 * to a list of millions of entries, and those are not the arrays that `limitMemory` counts. pdf.js unpacks a page while it
 * reads it letter by letter, so nothing much is there yet when this stops it.
 *
 * It keeps its parts to itself. Each of these properties is set by one of them only, so the first one that sets it shows
 * which it is. None of them may be one that pdf.js asks for with `in`. After an update of pdf.js that changes this, no file opens (`allMet`), and a test fails.
 */
export function limitValues(mostLetters: number = PDF_LIMITS.letters, mostValues: number = PDF_LIMITS.values, mostEntries: number = PDF_LIMITS.entries) {
  const undo: (() => void)[] = [];
  const waiting = new Set<string>();
  const stop = (): never => { over = true; throw new RangeError('This file needs too much memory'); };
  const add = (count: number) => { values += count; if (!(values <= mostValues)) stop(); };
  const when = (property: string, met: (self: object) => void) => {
    waiting.add(property);
    Object.defineProperty(everything, property, { configurable: true, set(this: object, value: unknown) {
      delete everything[property];
      waiting.delete(property);
      Object.defineProperty(this, property, { value, configurable: true, enumerable: true, writable: true });
      met(this);
    } });
    undo.push(() => { delete everything[property]; });
  };
  /** Puts `wrap` around a function of the kind that `self` is, or of the one that kind is made from. */
  const around = (self: object, name: string, wrap: (real: (...given: unknown[]) => unknown) => (this: object, ...given: unknown[]) => unknown) => {
    let kind = Object.getPrototypeOf(self) as Kind;
    while (Object.getPrototypeOf(kind) !== Object.prototype && Object.getPrototypeOf(kind)) kind = Object.getPrototypeOf(kind) as Kind;
    const real = kind[name] as (...given: unknown[]) => unknown;
    kind[name] = wrap(real) as never;
    undo.push(() => { kind[name] = real as never; });
  };

  // Every letter of what is written in the file: pages, fonts' tables of letters, and the objects themselves.
  when('knownCommands', (lexer) => around(lexer, 'nextChar', (real) => function () {
    letters += 1;
    if (letters > mostLetters) stop();
    return real.call(this);
  }));
  // Every entry of a list or dictionary. What stands alone is a step of drawing or belongs to one.
  let inside = 0;
  when('allowStreams', (parser) => around(parser, 'getObj', (real) => function (cipher) {
    if (inside) add(1);
    inside += 1;
    try { return real.call(this, cipher); } finally { inside -= 1; }
  }));
  // A font can say in a few letters that millions of codes stand for something.
  when('useCMap', (map) => { for (const name of ['mapCidRange', 'mapBfRange']) around(map, name, (real) => function (first, last, to) {
    add(Math.max(0, Number(last) - Number(first)));
    return real.call(this, first, last, to);
  }); });
  // Points of a shading made of triangles, which are read as bits.
  when('tmpCompsBuf', (reader) => around(reader, 'readCoordinate', (real) => function () { add(1); return real.call(this); }));
  // The list of all objects of a file.
  when('startXRefQueue', (list) => around(list, 'readXRefStream', (real) => function (stream) {
    const ranges = (this as { streamState?: { entryRanges?: unknown } }).streamState?.entryRanges;
    if (Array.isArray(ranges)) for (let at = 1; at < ranges.length; at += 2) add(Number(ranges[at]) || 0);
    return real.call(this, stream);
  }));
  waiting.delete('useCMap');
  waiting.delete('tmpCompsBuf');

  // Fonts, pictures and whatever else reads a file by itself build long lists, too. Every list grows by one of these, so here
  // all of them are counted, a thousand entries at a time. A list that is written to by its places is not seen.
  const { Array: Real } = globalThis;
  const grow = (before: number, by: number) => {
    const more = Math.floor((before + by) / 1_024) - Math.floor(before / 1_024);
    if (!(more > 0)) return;
    entries += more * 1_024;
    if (entries > mostEntries) stop();
  };
  const { push, unshift } = Real.prototype;
  const [setMap, addSet] = [Map.prototype.set, Set.prototype.add];
  Real.prototype.push = function (this: unknown[], ...given: unknown[]) {
    if (given.length === 1 && (this.length & 1_023) !== 1_023) return push.call(this, given[0]);
    grow(this.length, given.length);
    return Reflect.apply(push, this, given);
  };
  Real.prototype.unshift = function (this: unknown[], ...given: unknown[]) { grow(this.length, given.length); return Reflect.apply(unshift, this, given); };
  Map.prototype.set = function (key, value) { if ((this.size & 1_023) === 1_023) grow(this.size, 1); return setMap.call(this, key, value); };
  Set.prototype.add = function (value) { if ((this.size & 1_023) === 1_023) grow(this.size, 1); return addSet.call(this, value); };
  undo.push(() => { Object.assign(Real.prototype, { push, unshift }); Map.prototype.set = setMap; Set.prototype.add = addSet; });
  // `Array(n)` makes room for a table whose size the file names. A list written out is not made this way.
  const Limited = function (...given: unknown[]) {
    if (given.length === 1 && typeof given[0] === 'number' && given[0] > 4_096) add(given[0] / 4);
    return Reflect.construct(Real, given, new.target && new.target !== Limited ? new.target : Real);
  } as unknown as ArrayConstructor;
  Object.setPrototypeOf(Limited, Real);
  Object.defineProperty(Limited, 'prototype', { value: Real.prototype });
  globalThis.Array = Limited;
  undo.push(() => { globalThis.Array = Real; });

  unmet = () => waiting.size > 0;
  return () => { unmet = () => false; letters = values = entries = past = 0; over = false; for (const back of undo.reverse()) back(); };
}
let unmet = () => false;
/** Whether the parts that every file needs were found. */
export const allMet = () => !unmet();
