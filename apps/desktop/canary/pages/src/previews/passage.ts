import { cellPlain, type TableSheet } from './table-types';

/** What to go to in a file: lines that were cited from its text, or words that somebody looked for. */
export interface Place { text: string; typed: boolean }

/** Letters and digits alone, without case or accents. `from` says where each of them stood. */
export function squeeze(text: string): { bare: string; from: number[] } {
  let bare = '';
  const from: number[] = [];
  let at = 0;
  for (const letter of text) {
    const plain = letter < '\x7f' ? letter.toLowerCase() : letter.normalize('NFD').toLowerCase().replace(/đ/g, 'd');
    for (const part of plain) if (/[\p{L}\p{N}]/u.test(part)) { bare += part; for (let unit = 0; unit < part.length; unit += 1) from.push(at); }
    at += letter.length;
  }
  return { bare, from };
}
const bareOf = (text: string) => squeeze(text).bare;

/** A line can look different on the page: an address behind a link is not drawn, and a name before a colon stands elsewhere. */
function formsOf(line: string) {
  const drawn = line.replace(/\]\([^)\s]*\)/g, ']');
  const after = /^.{1,80}?:\s+(\S.*)$/.exec(drawn)?.[1] ?? '';
  return [...new Set([bareOf(line), bareOf(drawn), bareOf(after)])].filter((form, index) => form.length > (index ? 3 : 0));
}

/** The longest lines are the surest, and more than these say nothing new. */
const ANCHORS = 12;
const REPEATS = 200;

/** Where the lines of a passage stand in `bare`, in order. A line that is there several times is the one with the others around it. */
export function linesIn(bare: string, { text, typed }: Place): [start: number, end: number][] {
  const lines = (typed ? [text] : text.split('\n')).map(formsOf).filter((forms) => forms.length);
  const whole = lines.map(([form]) => form).join('');
  const at = whole ? bare.indexOf(whole) : -1;
  if (at >= 0) return [[at, at + whole.length]];
  if (typed) {
    // Not side by side: the first place of the longest word.
    const word = text.split(/\s+/).map(bareOf).filter((item) => bare.includes(item)).sort((a, b) => b.length - a.length)[0];
    return word ? [[bare.indexOf(word), bare.indexOf(word) + word.length]] : [];
  }
  const near = whole.length * 2 + 400;
  const around = (anchor: number, start: number, length: number) => {
    const found: [number, number][] = [[start, start + length]];
    for (let index = anchor - 1, end = start; index >= 0; index -= 1) {
      const [place, form] = lines[index]!.map((item) => [bare.lastIndexOf(item, end - item.length), item] as const).find(([place]) => place >= 0 && start - place < near) ?? [];
      if (place === undefined || !form || place + form.length > end) continue;
      found.unshift([place, place + form.length]);
      end = place;
    }
    for (let index = anchor + 1, end = start + length; index < lines.length; index += 1) {
      const [place, form] = lines[index]!.map((item) => [bare.indexOf(item, end), item] as const).find(([place]) => place >= 0 && place - start < near) ?? [];
      if (place === undefined || !form) continue;
      found.push([place, place + form.length]);
      end = place + form.length;
    }
    return found;
  };
  const longest = lines.map((forms, index) => ({ forms, index })).sort((a, b) => b.forms[0]!.length - a.forms[0]!.length).slice(0, ANCHORS);
  for (const { forms, index } of longest) {
    let best: [number, number][] = [];
    const wide = (found: [number, number][]) => found.length ? found.at(-1)![1] - found[0]![0] : 0;
    for (const form of forms) {
      // One short word is almost everywhere.
      if (form.length < 6 && lines.length > 1) continue;
      for (let start = bare.indexOf(form), tries = 0; start >= 0 && tries < REPEATS; start = bare.indexOf(form, start + 1), tries += 1) {
        const found = around(index, start, form.length);
        if (found.length > best.length || (found.length === best.length && wide(found) < wide(best))) best = found;
      }
      if (best.length) return best;
    }
  }
  return [];
}

/** The rows of a sheet that a passage holds, or the first ones with every word that was looked for, as places in `rows`. */
export function rowsIn(sheet: TableSheet, { text, typed }: Place): number[] {
  const known = new Map<string, string>();
  const bare = (cell: TableSheet['rows'][number][number]) => {
    const written = Array.isArray(cell) ? String(Math.abs(cell[0])) : cellPlain(cell);
    let plain = known.get(written);
    if (plain === undefined) known.set(written, plain = bareOf(written));
    // "1.250,50" and 1250.5 share these digits.
    return Array.isArray(cell) ? plain.replace(/^0+(?=.)|0+$/g, '') : plain;
  };
  const found: number[] = [];
  if (typed) {
    const words = text.split(/\s+/).map(bareOf).filter(Boolean);
    if (!words.length) return [];
    for (const [index, row] of sheet.rows.entries()) {
      const cells = row.map(bare);
      if (words.every((word) => cells.some((cell) => cell.includes(word)))) { found.push(index); if (found.length === 20) break; }
    }
    return found;
  }
  const lines = [...new Set(text.split('\n').map(bareOf))].filter((line) => line.length > 1);
  for (const [index, row] of sheet.rows.entries()) {
    // A day can be written in another order there, so it decides nothing.
    const cells = row.flatMap((cell, column) => cell === '' || sheet.columns[column]?.kind === 'date' ? [] : bare(cell) || []);
    const days = row.reduce((sum, cell, column) => sum + (sheet.columns[column]?.kind === 'date' ? bareOf(cellPlain(cell)).length : 0), 0);
    if (!cells.length) continue;
    if (lines.some((line) => {
      let [at, all] = [0, days];
      for (const cell of cells) {
        const place = line.indexOf(cell, at);
        if (place < 0) return false;
        at = place + cell.length;
        all += cell.length;
      }
      // A short row fits into almost every long line.
      return all >= line.length * 0.6;
    })) found.push(index);
  }
  return found;
}

/** Parts of a passage for a page whose words can stand in another order: each a few words long, spread over all of it. */
export function piecesOf({ text, typed }: Place, most = 12): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (typed) return words.length > 1 ? [words.join(' '), ...words] : words;
  const pieces: string[] = [];
  for (let at = 0; at < words.length; at += 5) if (words.length - at >= 3 || !pieces.length) pieces.push(words.slice(at, at + 5).join(' '));
  if (pieces.length <= most) return pieces;
  return Array.from({ length: most }, (_, index) => pieces[Math.floor(index * pieces.length / most)]!);
}
