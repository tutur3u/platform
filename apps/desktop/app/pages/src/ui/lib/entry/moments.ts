import { dayOrder, readWhen, type When } from './when';

export interface Moment { when: When | null; text: string }

/** A line that ends a list or a table by starting something else. */
export const BLOCK = /^ {0,3}(?:#{1,6}(?:\s|$)|>|`{3}|~{3}|\d{1,9}[.)]\s|([-*_])(?:[ \t]*\1){2,}[ \t]*$|<[a-z!/?])/i;
export const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

export const indent = (line: string) => {
  let width = 0;
  for (const letter of line) if (letter === ' ') width++; else if (letter === '\t') width += 4 - width % 4; else break;
  return width;
};
export const blank = (line: string) => !line.trim();
/** Takes the indentation of a list item off a line that continues it. */
const dedent = (line: string, by: number) => line.replace(/^[ \t]+/, (space) => ' '.repeat(Math.max(0, indent(space) - by)));

/** The first line after its date, with a bold mark that spanned both closed and opened again. */
function moment(first: string, rest: string[], order: ReturnType<typeof dayOrder>): Moment {
  const mark = /^(?:\*\*|__|\*|_)/.exec(first)?.[0] ?? '';
  const when = readWhen(first.slice(mark.length), order);
  if (!when) return { when, text: [first, ...rest].join('\n').trimEnd() };
  const separators = /^(?:\s*[–—:,]|\s*-(?=\s)|\.(?=\s|$))?\s*/;
  let text = first.slice(mark.length + when.text.length).replace(separators, '');
  if (mark) text = text.startsWith(mark) ? text.slice(mark.length).replace(separators, '') : mark + text;
  // What follows the date is a sentence, even when it starts with a sign that would start a block.
  text = text.replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2').replace(/^(?=#{1,6}(?:\s|$)|>|[-+]\s|`{3}|~{3}|\|)/, '\\');
  return { when, text: [text, ...rest].join('\n').trim() };
}

/** The items of the list that starts at a line, and the line after it. */
export function readList(lines: string[], from: number): { to: number; items: Moment[]; dated: number } {
  const sign = lines[from]!.trimStart()[0];
  const items: string[][] = [];
  let content = 0;
  let to = from;
  for (let at = from; at < lines.length; at++) {
    const line = lines[at]!;
    if (blank(line)) { items.at(-1)?.push(''); continue; }
    const width = indent(line);
    if (items.length && width >= content) items.at(-1)!.push(dedent(line, content));
    else {
      const bullet = RULE.test(line) ? null : /^( {0,3})([-*+])([ \t]+)([^\n]*)$/.exec(line);
      if (bullet && bullet[2] === sign) {
        const space = indent(bullet[3]!.replace(/\t/g, '    '));
        content = bullet[1]!.length + 1 + (space > 4 ? 1 : space);
        items.push([bullet[4]!]);
      } else if (!bullet && !blank(lines[at - 1]!) && !BLOCK.test(line)) items.at(-1)!.push(line.trimStart());
      else break;
    }
    to = at + 1;
  }
  const order = dayOrder(items.map(([first]) => first!));
  const read = items.map(([first, ...rest]) => moment(first!.normalize('NFC'), rest, order));
  const dated = read.filter((item) => item.when).length;
  return { to, items: read, dated };
}

/** Lines that are one list and nothing else, or null. */
export function listMoments(lines: string[]): Moment[] | null {
  const from = lines.findIndex((line) => !blank(line));
  if (from < 0 || !/^ {0,3}[-*+][ \t]/.test(lines[from]!) || RULE.test(lines[from]!)) return null;
  const { to, items } = readList(lines, from);
  return lines.slice(to).every(blank) ? items : null;
}
