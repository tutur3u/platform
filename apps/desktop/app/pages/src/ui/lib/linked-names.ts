import { usualBreak } from './entry/line-breaks';

/** `[[Title]]` or `[[Title|shown text]]`, as `domain/wikilinks` reads it. */
const LINK = /\[\[([^[\]\n|]{1,200})(?:\|([^[\]\n]{0,200}))?\]\]/g;

/** A link inside a text. `raw` is how it is written, `title` the record it names and `shown` what a person reads. */
export interface Named { raw: string; title: string; shown: string }
/** A link and where its name stands in the text a person reads. */
export interface Mark extends Named { at: number; end: number }

function linksIn(text: string) {
  return [...text.matchAll(LINK)].flatMap((match) => {
    const title = match[1]!.trim();
    return title ? [{ raw: match[0], title, shown: match[2]?.trim() || title, at: match.index }] : [];
  });
}

/** A text as a person reads it: every link is only its name. */
export function readNames(text: string): { text: string; marks: Mark[] } {
  let read = '';
  let from = 0;
  const marks = linksIn(text).map(({ at, ...link }) => {
    read += text.slice(from, at);
    from = at + link.raw.length;
    const start = read.length;
    read += link.shown;
    return { ...link, at: start, end: read.length };
  });
  return { text: read + text.slice(from), marks };
}

/** The text with its links again. */
function writeNames(read: string, marks: readonly Mark[]) {
  let text = '';
  let from = 0;
  for (const { at, end, raw } of marks) { text += read.slice(from, at) + raw; from = end; }
  return text + read.slice(from);
}

/**
 * What was typed into a text that shows only names, with its links again. A name that was typed into is a plain word from
 * then on, and every other link stays as it was written. `caret` stands where the typing ended, which tells two equal names
 * apart. The new caret is counted in the text as it is read afterwards.
 */
export function typeNames(before: string, typed: string, caret = typed.length): { text: string; caret: number } {
  const { text: old, marks } = readNames(before);
  let tail = 0;
  const most = Math.min(old.length, typed.length - Math.min(caret, typed.length));
  while (tail < most && old[old.length - 1 - tail] === typed[typed.length - 1 - tail]) tail++;
  let head = 0;
  while (head < Math.min(old.length, typed.length) - tail && old[head] === typed[head]) head++;
  // Typing that ended somewhere else, as after Undo, can share more at the end than the caret says.
  while (tail < Math.min(old.length, typed.length) - head && old[old.length - 1 - tail] === typed[typed.length - 1 - tail]) tail++;
  const moved = typed.length - old.length;
  const kept = marks.flatMap((mark) => mark.end <= head ? [mark] : mark.at >= old.length - tail ? [{ ...mark, at: mark.at + moved, end: mark.end + moved }] : []);
  const text = writeNames(typed, kept);
  const place = writeNames(typed.slice(0, caret), kept.filter(({ end }) => end <= caret));
  return { text, caret: readNames(place).text.length };
}

/** The text without one of its links. The name stays as a plain word. */
export function unlink(text: string, index: number) {
  const { text: read, marks } = readNames(text);
  return writeNames(read, marks.filter((_, at) => at !== index));
}

/**
 * One piece of a list: a linked name with what is said about it, or lines of text. `raw` and then `end` is exactly what is
 * written, so all pieces one after another are the text itself.
 */
export interface Piece { kind: 'name' | 'text'; raw: string; end: string }
const NAME = /^(\s*(?:(?:[-*•–]|\d{1,3}[.)])\s+)?)(\[\[[^[\]\n|]{1,200}(?:\|[^[\]\n]{0,200})?\]\])(\s*[,:;–—-]?\s*)([^]*?)(\s*)$/;
const BETWEEN = /^\s*[,;·&+/]?\s*$/;

/** The parts of a piece that is a name: the link, and what is said about it. Null when the line is something else. */
export function nameOf(raw: string) {
  const match = NAME.exec(raw);
  const link = match && linksIn(match[2]!)[0];
  if (!link) return null;
  const [, before, written, gap, note, after] = match as unknown as string[];
  // “[[Ana]] leads the team” is a sentence, and “[[Ana]], editor” is a name with a role.
  if (note && !/[,:;–—-]/.test(gap!) && !/^[(–—]/.test(note)) return null;
  if (linksIn(note!).length) return null;
  return { ...link, before: before!, written: written!, gap: gap!, note: note!, after: after! };
}

/** The same piece saying something else about its name, or nothing. */
export function noted(piece: Piece, said: string): Piece {
  const name = nameOf(piece.raw);
  if (!name) return piece;
  const note = said.replace(/\[\[|\]\]|[\r\n]/g, '').trim();
  const joined = name.note && (/\S/.test(name.gap) || /^[(–—]/.test(note));
  const gap = joined ? name.gap : `${name.gap.trimEnd() || ','} `;
  // Another name on the same line would read as part of the note.
  const end = note && piece.end && !/[\r\n]/.test(piece.end) ? '\n' : piece.end;
  return { ...piece, raw: name.before + name.written + (note && gap + note) + name.after, end };
}

/** Several links on one line with nothing but commas between them, one piece each. */
function namesOnLine(raw: string, end: string): Piece[] | null {
  const links = linksIn(raw);
  if (links.length < 2) return nameOf(raw) ? [{ kind: 'name', raw, end }] : null;
  const pieces: Piece[] = [];
  let from = 0;
  for (const [index, link] of links.entries()) {
    const next = links[index + 1];
    const stop = link.at + link.raw.length;
    const between = next ? raw.slice(stop, next.at) : '';
    if (!BETWEEN.test(between)) return null;
    const own = raw.slice(from, next ? stop : raw.length);
    if (!nameOf(own)) return null;
    pieces.push({ kind: 'name', raw: own, end: next ? between : end });
    from = next?.at ?? raw.length;
  }
  return pieces;
}

/** A list such as key people in pieces: each name on its own, and other lines together as text. */
export function cutNames(text: string): Piece[] {
  const parts = text.split(/(\r\n|\r|\n)/);
  const pieces: Piece[] = [];
  for (let at = 0; at < parts.length; at += 2) {
    const raw = parts[at]!;
    const end = parts[at + 1] ?? '';
    const names = namesOnLine(raw, end);
    const last = pieces.at(-1);
    if (names) pieces.push(...names);
    else if (last?.kind === 'text') { last.raw += last.end + raw; last.end = end; }
    else if (raw || end) pieces.push({ kind: 'text', raw, end });
  }
  return pieces;
}
export const joinPieces = (pieces: readonly Piece[]) => pieces.map(({ raw, end }) => raw + end).join('');

/** The list without one piece, and without the comma or the line break that belonged to it. */
export function dropPiece<T extends Pick<Piece, 'raw' | 'end'>>(pieces: readonly T[], index: number): T[] {
  const gone = pieces[index];
  const before = pieces[index - 1];
  const rest = pieces.filter((_, at) => at !== index);
  const newLine = (end: string) => /[\r\n]/.test(end);
  if (gone && before && (index === pieces.length - 1 || (newLine(gone.end) && !newLine(before.end)))) rest[index - 1] = { ...before, end: gone.end };
  return rest;
}

/** The list with one more line at the end. What is there already stays as it is. */
export function addPiece<T extends Piece>(pieces: readonly T[], added: T): T[] {
  const last = pieces.at(-1);
  if (!last || /[\r\n]$/.test(last.end) || (!last.end && /[\r\n]$/.test(last.raw))) return [...pieces, added];
  return [...pieces.slice(0, -1), { ...last, end: usualBreak(joinPieces(pieces)) }, added];
}

/** A title as it can stand inside [[ ]]. */
const linkable = (title: string) => title.replace(/[[\]|\s]+/g, ' ').trim().slice(0, 200).trim();
/** The line for a record that was picked, or nothing when its title has no letter that a link can hold. */
export const lineForTitle = (title: string) => linkable(title) && `[[${linkable(title)}]]`;
/** The line for a name that was typed, with what stands after a comma as what is said about it. */
export function lineForText(typed: string) {
  const [name = '', ...note] = typed.split(',');
  const said = note.join(',').replace(/\[\[|\]\]/g, '').trim();
  return lineForTitle(name) && `${lineForTitle(name)}${said && `, ${said}`}`;
}

/** The first letters of the first and the last word, for a round picture. */
export function initialsOf(name: string) {
  const words = name.match(/[\p{L}\p{N}][^\s]*/gu) ?? [];
  return [words[0], words.length > 1 ? words.at(-1) : undefined].map((word) => word ? [...word][0]! : '').join('').toLocaleUpperCase();
}
