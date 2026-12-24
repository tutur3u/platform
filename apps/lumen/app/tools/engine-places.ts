/**
 * Makes the table in release/engine.ts for another version of Bun: `bun tools/engine-places.ts [FILE]`, on a Mac. It only
 * prints, and a build never runs it. Before the table is used, compare Bun's own list of variables (src/bun_core/env_var.rs)
 * with the one before, and run desktop/engine.test.cjs.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const NAMES = ['BUN_BE_BUN', 'BUN_OPTIONS', 'BUN_INSPECT', 'BUN_INSPECT_CONNECT_TO', 'BUN_INSPECT_PRELOAD', 'BUN_INTERNAL_WEBVIEW_HOST'];
const PREFIX = [...'BUN_JSC_'].map((letter) => letter.charCodeAt(0));

const NOT_SET = 0xaa1f03e0; // mov x0, xzr, in place of a call of getenv
const NO_LETTER = 0x100 << 10; // no byte has this value, so a comparison with it never holds
/** How far apart the comparisons of the eight letters may lie. */
const NEAR = 40;

const unknown = (what: string) => new Error(`This Bun is not built as expected (${what}). No table can be made for it`);
const label = (file: Buffer, at: number) => file.toString('latin1', at, at + 16).replace(/\0+$/, '');

/** The machine code of a program for Apple silicon, and where it calls getenv through. */
function parts(file: Buffer) {
  if (file.readUInt32LE(0) !== 0xfeedfacf || file.readUInt32LE(4) !== 0x0100000c) throw unknown('kind of file');
  let code: { from: number; size: number } | undefined, stubs: { from: number; size: number; first: number; each: number } | undefined;
  let symbols = 0, names = 0, indirect = 0;
  for (let left = file.readUInt32LE(16), at = 32; left > 0; left -= 1, at += file.readUInt32LE(at + 4)) {
    const kind = file.readUInt32LE(at);
    if (kind === 0x19 && label(file, at + 8) === '__TEXT') {
      const base = file.readBigUInt64LE(at + 24);
      for (let n = file.readUInt32LE(at + 64), section = at + 72; n > 0; n -= 1, section += 80) {
        const from = file.readUInt32LE(section + 48), size = Number(file.readBigUInt64LE(section + 40));
        // Everything below counts in places of the file, which are also the distances in memory.
        if (file.readBigUInt64LE(section + 32) - base !== BigInt(from)) throw unknown('sections');
        if (label(file, section) === '__text') code = { from, size };
        if (label(file, section) === '__stubs') stubs = { from, size, first: file.readUInt32LE(section + 68), each: file.readUInt32LE(section + 72) };
      }
    } else if (kind === 2) [symbols, names] = [file.readUInt32LE(at + 8), file.readUInt32LE(at + 16)];
    else if (kind === 0xb) indirect = file.readUInt32LE(at + 56);
  }
  if (!code || !stubs?.each || !symbols || !indirect) throw unknown('sections');
  const getenv = new Set<number>();
  for (let i = 0; i < stubs.size / stubs.each; i += 1) {
    const symbol = file.readUInt32LE(indirect + 4 * (stubs.first + i));
    if (symbol >= 0x40000000) continue;
    const name = names + file.readUInt32LE(symbols + 16 * symbol);
    if (file.toString('latin1', name, file.indexOf(0, name)) === '_getenv') getenv.add(stubs.from + i * stubs.each);
  }
  return { code, getenv };
}

/** Every place that names one of the variables has to be a plain call of getenv. */
function placesOf(file: Buffer) {
  const { code, getenv } = parts(file);
  const places = new Map<number, string>();
  for (const name of NAMES) for (let at = file.indexOf(`\0${name}\0`, 0, 'latin1'); at >= 0; at = file.indexOf(`\0${name}\0`, at + 1, 'latin1')) places.set(at + 1, name);
  const words = new Uint32Array(file.buffer.slice(file.byteOffset + code.from, file.byteOffset + code.from + code.size));
  const word = (i: number) => words[i] ?? 0;
  const found: [place: number, before: number, after: number, name: string][] = [];
  /** The number a byte is compared with, or -1: cmp w, #number. */
  const compared = (i: number) => (word(i) & 0xffc0001f) >>> 0 === 0x7100001f ? (word(i) >>> 10) & 0xfff : -1;
  const put = (i: number, value: number, name: string) => found.push([code.from + i * 4, word(i), value >>> 0, name]);
  const pages: number[] = Array(32).fill(-1);
  for (let i = 0; i < words.length; i += 1) {
    const now = word(i), here = code.from + i * 4, register = now & 31;
    const distance = ((now << 8) >> 13) * 4 + ((now >>> 29) & 3); // of adr, and in pages of adrp
    let points = -1;
    if ((now & 0x9f000000) >>> 0 === 0x90000000) pages[register] = here - (here % 4096) + distance * 4096;
    else if ((now & 0x9f000000) >>> 0 === 0x10000000) points = here + distance;
    else if ((now & 0xffc00000) >>> 0 === 0x91000000) points = pages[(now >>> 5) & 31]! + ((now >>> 10) & 0xfff);
    const name = places.get(points);
    if (name) {
      const next = word(i + 1), call = here + 4 + ((next << 6) >> 4);
      if (register !== 0 || (next & 0xfc000000) >>> 0 !== 0x94000000 || !getenv.has(call)) throw unknown(`${name} at ${here.toString(16)}`);
      put(i + 1, NOT_SET, name);
    }
    if (compared(i) === PREFIX[0]) {
      let letter = 1;
      for (let k = i + 1; k < i + NEAR && letter < PREFIX.length; k += 1) if (compared(k) === PREFIX[letter]) letter += 1;
      if (letter === PREFIX.length) put(i, (now & ~(0xfff << 10)) | NO_LETTER, 'BUN_JSC_*');
    }
  }
  const times = (name: string) => found.filter((row) => row[3] === name).length;
  for (const name of NAMES) if (!times(name)) throw unknown(`${name} is read nowhere`);
  if (times('BUN_JSC_*') !== 1) throw unknown('BUN_JSC_* is not read exactly once');
  return found;
}

const file = readFileSync(process.argv[2] ?? process.execPath);
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const hex = (value: number) => `0x${value.toString(16)}`;
const found = placesOf(file);
console.log(`const BEFORE = '${sha256(file)}';`);
for (const [place, before, after, name] of found) {
  console.log(`  [${hex(place)}, ${hex(before)}, ${hex(after)}], // ${name}`);
  file.writeUInt32LE(after, place);
}
console.log(`const AFTER = '${sha256(file)}';`);
