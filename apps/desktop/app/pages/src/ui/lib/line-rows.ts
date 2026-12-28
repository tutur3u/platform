import { sameText } from '../../domain/same-text';
import { usualBreak } from './entry/line-breaks';
import { addPiece, cutNames, dropPiece, joinPieces, nameOf, readNames } from './linked-names';

/**
 * One line of a list such as goals. `raw` and `end` are what is written. `hidden` is an empty line of the saved text, which
 * stays there and is not shown. `fresh` is a row the person has not written in, which is not part of the text.
 */
export interface Row { id: number; raw: string; end: string; hidden?: boolean; fresh?: boolean }

let last = 0;
const row = (raw: string, end: string): Row => ({ id: ++last, raw, end });

/** A text in rows, always with one to write in. `names` can also be apart by a semicolon, which stays as it is written. */
export function cutRows(text: string, names = false): Row[] {
  const parts = text.split(names ? /([ \t]*;[ \t]*|\r\n|\r|\n)/ : /(\r\n|\r|\n)/);
  const rows: Row[] = [];
  for (let at = 0; at < parts.length; at += 2) {
    const raw = parts[at]!;
    const end = parts[at + 1] ?? '';
    if (raw || end) rows.push({ ...row(raw, end), hidden: !raw.trim() });
  }
  return rows.some(({ hidden }) => !hidden) ? rows : [...rows, { ...row('', ''), fresh: true }];
}

/** What the rows say. Only a line that has another one after it for the first time gets a line break. */
export function joinRows(rows: readonly Row[]) {
  const used = rows.filter(({ fresh, raw }) => !fresh || raw);
  const newLine = usualBreak(used.map(({ raw, end }) => raw + end).join(''));
  return used.map(({ raw, end }, index) => raw + (end || (index < used.length - 1 ? newLine : ''))).join('');
}

/** The rows after something, and the row and place where writing goes on. */
export interface Edited { rows: Row[]; at?: { id: number; caret: number } }

/** A row that says something else. A line break in it, typed or pasted, makes rows of their own. */
export function writeRow(rows: readonly Row[], id: number, text: string): Edited {
  const index = rows.findIndex((item) => item.id === id);
  const old = rows[index];
  if (!old) return { rows: [...rows] };
  const parts = text.split(/\r\n|\r|\n/);
  if (parts.length === 1) return { rows: rows.map((item) => item === old ? { ...old, raw: text, fresh: !text } : item) };
  const lines = parts.filter((part, at) => part.trim() || (parts.length === 2 && at < 2));
  if (!lines.some((line) => line.trim())) return { rows: [...rows] };
  const made = lines.map((line, at) => ({ ...(at ? row(line, old.end) : { ...old, raw: line }), fresh: !line }));
  const to = made.at(-1)!;
  // One Enter goes on at the start of the new row, and after more lines writing goes on at their end.
  return { rows: rows.flatMap((item) => item === old ? made : [item]), at: { id: to.id, caret: parts.length === 2 ? 0 : readNames(to.raw).text.length } };
}

const shownBefore = (rows: readonly Row[], index: number) => rows.slice(0, index).findLast(({ hidden }) => !hidden);

/** The row joined to the one above it, as Backspace does at the start of a line. */
export function joinUp(rows: readonly Row[], id: number): Edited | null {
  const index = rows.findIndex((item) => item.id === id);
  const above = shownBefore(rows, index);
  if (!above) return null;
  const raw = above.raw + rows[index]!.raw;
  return { rows: dropPiece(rows, index).map((item) => item.id === above.id ? { ...item, raw, fresh: !raw } : item), at: { id: above.id, caret: readNames(above.raw).text.length } };
}

/** The list without a row, and still with one to write in. */
export function dropRow(rows: readonly Row[], id: number): Row[] {
  const rest = dropPiece(rows, rows.findIndex((item) => item.id === id));
  return rest.some(({ hidden }) => !hidden) ? rest : [...rest, { ...row('', ''), fresh: true }];
}

/** The list with an empty row at its end, or the one that is there already. */
export function addRow(rows: readonly Row[]): Edited {
  const end = rows.findLast(({ hidden }) => !hidden);
  if (end?.fresh) return { rows: [...rows], at: { id: end.id, caret: 0 } };
  const added = { ...row('', ''), fresh: true };
  return { rows: [...rows, added], at: { id: added.id, caret: 0 } };
}

/** The list with a row at another place among those that are shown. Line breaks and empty lines stay where they are. */
export function moveRow(rows: readonly Row[], id: number, to: number): Row[] {
  const shown = rows.filter(({ hidden }) => !hidden);
  const from = shown.findIndex((item) => item.id === id);
  if (from < 0 || to < 0 || to >= shown.length || from === to) return [...rows];
  const order = shown.filter((item) => item.id !== id);
  order.splice(to, 0, shown[from]!);
  let at = 0;
  return rows.map((item) => item.hidden ? item : { ...order[at++]!, end: item.end });
}

const linesOf = (text: string) => text.split(/\r\n|\r|\n/).filter((line) => line.trim());
const sameLine = (a: string, b: string) => {
  const [one, other] = [nameOf(a), nameOf(b)];
  return one && other ? sameText(one.title, other.title) : a.trim() === b.trim();
};
/** The lines of a suggestion that a text does not have yet. A name that is there already is not new, whatever is said about it. */
export const newLines = (current: string, suggested: string) => {
  const known = linesOf(current);
  return linesOf(suggested).filter((line, index, all) => !known.some((other) => sameLine(line, other)) && all.findIndex((other) => sameLine(line, other)) === index);
};
/** Whether taking a suggestion as it is would drop a line of the text. */
export const dropsLines = (current: string, suggested: string) => newLines(suggested, current).length > 0;
/** The text with one more line. */
export const withLine = (current: string, line: string) => joinPieces(addPiece(cutNames(current), { kind: 'text', raw: line.trim(), end: '' }));
/** The suggestion without one of its lines. */
export const withoutLine = (suggested: string, line: string) => suggested.split(/\r\n|\r|\n/).filter((other) => other !== line).join('\n');
