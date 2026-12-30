import { Failed } from '../engine/calls.ts';

const BLOCK = 512;
/** They stand at the start of every one, in this order. */
const FIRST = ['processed.json', 'raw-inputs.json', 'facts.json'];
/** Then the text of files, and the files themselves. */
const REST = /^(?:extracted|raw)\/(?!\.)[a-zA-Z0-9._-]{1,90}$/;

const isEmpty = (block: Buffer) => block.every((byte) => byte === 0);
/** A number in octal, as this format has them. */
const numberAt = (block: Buffer, from: number, to: number) => {
  const text = block.toString('latin1', from, to).replace(/[\0 ]+$/, '');
  return /^[0-7]+$/.test(text) ? Number.parseInt(text, 8) : Number.NaN;
};
/** The sum over the head, with spaces where the sum itself stands. */
const sumOf = (block: Buffer) =>
  block.reduce((sum, byte, at) => sum + (at >= 148 && at < 156 ? 32 : byte), 0);

/**
 * Follows a TAR file while it is written, from one entry to the next. An answer
 * that breaks off looks like one that ended, so only this tells them apart.
 */
export function followArchive() {
  const head = Buffer.alloc(BLOCK);
  let filled = 0;
  /** What is still to come of this entry, with what fills its last block. */
  let left = 0;
  let entries = 0;
  /** Two empty blocks are the end, and nothing comes after them. */
  let empty = 0;
  let size = 0;
  const wrong = () => new Failed('bad_answer');

  const readHead = () => {
    if (isEmpty(head)) {
      empty += 1;
      return;
    }
    if (empty > 0) throw wrong();
    const name = head.toString('latin1', 0, 100).replace(/\0+$/, '');
    const known = FIRST[entries];
    if (known === undefined ? !REST.test(name) : name !== known) throw wrong();
    const bytes = numberAt(head, 124, 136);
    const isFile = head[156] === 0x30;
    if (!isFile || numberAt(head, 148, 156) !== sumOf(head)) throw wrong();
    if (!Number.isSafeInteger(bytes)) throw wrong();
    left = Math.ceil(bytes / BLOCK) * BLOCK;
    entries += 1;
  };

  return {
    push(part: Uint8Array): void {
      size += part.byteLength;
      let at = 0;
      while (at < part.byteLength) {
        if (empty === 2) throw wrong();
        const rest = part.byteLength - at;
        if (left > 0) {
          const now = Math.min(left, rest);
          left -= now;
          at += now;
          continue;
        }
        const now = Math.min(BLOCK - filled, rest);
        head.set(part.subarray(at, at + now), filled);
        filled += now;
        at += now;
        if (filled < BLOCK) return;
        filled = 0;
        readHead();
      }
    },
    /** Throws unless all of it was there. */
    end(): void {
      const isWhole = size % BLOCK === 0 && empty === 2;
      if (!isWhole || entries < FIRST.length) throw wrong();
    },
    get size() {
      return size;
    },
  };
}
