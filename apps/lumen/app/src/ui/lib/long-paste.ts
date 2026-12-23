import { cleanName, FILE_LIMITS } from '../../chat-files/types';
import { redact } from '../../secrets/redact';
import type { ChatFile } from '../chat-files';
import { QUESTION_LIMIT } from '../components/conversation-text';

/** A shorter text that no longer fits stays in the box, which then says how much is too much. */
const SHORT = 1_000;
const NAME = 60;

/** Whether a text that is pasted or dropped goes along as a file: it is longer than a question may be, or long and without room. */
export const becomesFile = (text: string, left: number) => text.length > QUESTION_LIMIT || (text.length > left && text.length >= SHORT);

/** A name from the first line with words. One that holds a key or password is not used, because names are shown and sent. */
export function nameFromText(text: string, otherwise: string) {
  const line = /[^\r\n]*[\p{L}\p{N}][^\r\n]*/u.exec(text.slice(0, 10_000))?.[0].slice(0, 400) ?? '';
  const plain = line.replace(/^[\s#>*+\-=_`|]+/, '').replace(/[\\/:*?"<>|`]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!plain || redact(line) !== line) return cleanName(`${otherwise}.txt`);
  const letters = [...plain];
  let short = letters.slice(0, NAME).join('');
  // Between words, unless the first one alone is longer than that.
  if (letters.length > NAME && letters[NAME] !== ' ') short = short.replace(/ [^ ]*$/, '');
  return cleanName(`${short.replace(/[\s.,;:!-]+$/, '') || otherwise}.txt`);
}

/** Pieces that each fit into one file, together exactly the text. A long one ends after a line. */
export function splitText(text: string, most: number = FILE_LIMITS.bytes) {
  // Nothing is longer than three bytes for each unit of a text.
  if (text.length * 3 <= most) return [text];
  const pieces: string[] = [];
  const [encoder, room] = [new TextEncoder(), new Uint8Array(most)];
  for (let at = 0; at < text.length;) {
    let end = at + encoder.encodeInto(text.slice(at, at + most), room).read;
    if (end < text.length) {
      const line = text.lastIndexOf('\n', end - 1) + 1;
      if (line > at + (end - at) / 2) end = line;
    }
    pieces.push(text.slice(at, end));
    at = end;
  }
  return pieces;
}

/** `have` are the files that wait already. Undefined when it needs more files than one question takes: then none is made. */
export function filesFromText(text: string, have: readonly ChatFile[], otherwise: string, most?: number): ChatFile[] | undefined {
  // No field of a page can hold a NUL either, and a file with one is taken for a program.
  const pieces = splitText(text.replaceAll('\0', '\ufffd'), most);
  if (have.length + pieces.length > FILE_LIMITS.files) return undefined;
  const taken = new Set(have.map(({ name }) => name));
  const base = nameFromText(text, otherwise).replace(/\.txt$/, '');
  return pieces.map((piece, index) => {
    const own = pieces.length > 1 ? `${base} (${index + 1} of ${pieces.length})` : base;
    let name = `${own}.txt`;
    for (let n = 2; taken.has(name); n++) name = `${own} ${n}.txt`;
    taken.add(name);
    const file = new File([piece], name, { type: 'text/plain' });
    return { id: crypto.randomUUID(), name, kind: 'text' as const, bytes: file.size, file, pasted: true, chars: piece.length };
  });
}

/** The words in the box with those of a file behind them, or nothing when they do not fit. */
export const withText = (draft: string, text: string) => [draft.trimEnd(), text].filter(Boolean).join('\n\n');
export const fitsBack = (draft: string, file: ChatFile, room: number) =>
  Boolean(file.pasted && file.file && file.chars !== undefined && file.chars + (draft.trim() ? draft.trimEnd().length + 2 : 0) <= room);

/** What one press of Undo takes back: these files, and the words that stood in the box when they became one. */
export interface PasteStep { files: ChatFile[]; before: string; after: string }
/**
 * Undo and Redo for texts that became files. The field knows nothing of them, so its own Undo would take back something
 * else. A step counts only while the box holds the words from right after it: later typing is undone first, by the field.
 */
export class PasteSteps {
  private done: PasteStep[] = [];
  private undone: PasteStep[] = [];

  add(step: PasteStep) { this.done.push(step); this.undone = []; }

  undo(value: string, files: readonly ChatFile[]) {
    const step = this.done.at(-1);
    if (!step || step.after !== value) return undefined;
    this.done.pop();
    // Taken out by hand or sent since.
    if (!step.files.every((file) => files.includes(file))) return undefined;
    this.undone.push(step);
    return { value: step.before, files: files.filter((file) => !step.files.includes(file)) };
  }

  redo(value: string, files: readonly ChatFile[]) {
    const step = this.undone.at(-1);
    if (!step || step.before !== value || files.length + step.files.length > FILE_LIMITS.files) return undefined;
    this.undone.pop();
    this.done.push(step);
    return { value: step.after, files: [...files, ...step.files] };
  }
}
