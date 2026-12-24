import { oneLine, withAbout } from './file-about';
import { count, openDocument, OpenText, ROW_GROUPS, TOO_LONG, value } from './open-document';
import { RAW_MAX_TEXT } from './raw-types';
import type { Parts } from './slides-parse';
import { down, everyTag, type Tag, tagsIn } from './xml-tree';

/** The most of one row that is written again for others that hold the same. */
const SAME = 1_000;
const CELL = 4_000;

/** "PT26H05M00S" is 26:05. */
const clock = (text: string) => {
  const found = /^(-?)P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:[.,]\d+)?S)?$/.exec(text);
  if (!found) return '';
  const [days, hours, minutes, seconds] = found.slice(2).map((part) => Number(part ?? 0)) as [number, number, number, number];
  return found[1] + [days * 24 + hours, minutes, ...(seconds ? [seconds] : [])].map((part) => String(part).padStart(2, '0')).join(':');
};
const columnName = (at: number): string => (at >= 26 ? columnName(Math.floor(at / 26) - 1) : '') + String.fromCharCode(65 + at % 26);

/** A cell as Excel files are read too: days and times in one fixed form and numbers as they are, however the sheet shows them. */
function cellWords(cell: Tag, reader: OpenText) {
  const shown = () => oneLine(tagsIn(cell).filter(({ name }) => name !== 'annotation').flatMap((item) => reader.block(item)).join('\n'));
  const number = value(cell, 'value');
  switch (value(cell, 'value-type')) {
    case 'float': return number || shown();
    case 'percentage': return number && Number.isFinite(Number(number)) ? `${Number((Number(number) * 100).toPrecision(12))}%` : shown();
    case 'currency': return number ? `${number} ${value(cell, 'currency')}`.trim() : shown();
    case 'date': return /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(value(cell, 'date-value'))?.slice(1).filter(Boolean).join(' ') || shown();
    case 'time': return clock(value(cell, 'time-value')) || shown();
    case 'boolean': return shown() || value(cell, 'boolean-value').toUpperCase();
    case 'string': return shown() || value(cell, 'string-value');
  }
  const text = shown();
  const formula = value(cell, 'formula').replace(/^\w+:/, '');
  return text || !formula ? text : `${formula.slice(0, CELL - 100)} [not calculated]`;
}

/** What was kept of another file that this one points to. */
const elsewhere = (table: Tag) => /^'.*'#\$/.test(value(table, 'name'));

interface Sheet { lines: string[]; comments: string[]; at: number; filled: number; hidden: number }

/** The words of an OpenDocument spreadsheet, sheet by sheet: its name, rows, comments, and what lies over the cells. */
export function parseOds(parts: Parts) {
  const read = new Map<Tag, Sheet>();
  let reader: OpenText | undefined;
  let length = 0, said = 0;
  const wide = new Set<string>();
  const sheetOf = (table: Tag) => {
    const sheet = read.get(table) ?? { lines: [], comments: [], at: 0, filled: 0, hidden: 0 };
    read.set(table, sheet);
    return sheet;
  };
  const take = (row: Tag, table: Tag, text: OpenText) => {
    const sheet = sheetOf(table);
    // Rows behind the most that is kept still count, and so do their comments.
    text.length = 0;
    text.wide = false;
    const line = text.cells(row, (cell, column) => {
      for (const note of tagsIn(cell, 'annotation')) if (said <= RAW_MAX_TEXT) for (const words of text.comment(note, `${columnName(column)}${sheet.at + 1}`)) { sheet.comments.push(words); said += words.length; }
      return cellWords(cell, text).slice(0, CELL);
    }).join('\t');
    const times = count(row, 'number-rows-repeated', 2 ** 20);
    sheet.at += times;
    if (text.wide) wide.add(oneLine(value(table, 'name')).slice(0, 60));
    if (!line) return;
    sheet.filled += times;
    if (value(row, 'visibility') === 'collapse' || value(row, 'visibility') === 'filter') sheet.hidden += times;
    for (let left = Math.min(times, SAME); left && length <= RAW_MAX_TEXT; left -= 1) { sheet.lines.push(line); length += line.length + 1; }
  };
  // Each row is used as soon as it ends, so a sheet with a million of them is never held as a whole.
  const document = openDocument(parts, 'spreadsheet', (row, around, styles) => {
    const [, , body, table, ...groups] = around;
    if (body?.name !== 'spreadsheet' || table?.name !== 'table' || !groups.every(({ name }) => ROW_GROUPS.has(name))) return false;
    if (!elsewhere(table)) take(row, table, reader ??= new OpenText({ styles }));
    return true;
  });
  const text = reader ?? new OpenText(document);
  const hidden = new Set([...everyTag(document.styles[0], 'style')].filter((style) => value(down(style, 'table-properties'), 'display') === 'false').map((style) => value(style, 'name')));
  const sheets: string[] = [];
  const sizes: string[] = [];
  let words = false;
  const tables = tagsIn(document.body, 'table');
  for (const table of tables) {
    const name = value(table, 'name');
    if (elsewhere(table)) continue;
    // Only a row in which the reading ended is still there.
    for (const row of text.rows(table)) take(row, table, text);
    const sheet = sheetOf(table);
    const filled = Math.min(sheet.filled, 2 ** 20);
    const columns = [...everyTag(table, 'table-column')].some((column) => value(column, 'visibility') === 'collapse');
    sizes.push(`${oneLine(name).slice(0, 100)} (${document.cut && table === tables.at(-1) ? 'at least ' : ''}${filled} ${filled === 1 ? 'row' : 'rows'}${sheet.hidden ? `, ${Math.min(sheet.hidden, filled)} hidden` : ''}${columns ? ', some columns hidden' : ''})`);
    text.length = 0;
    const lines = [...sheet.lines, ...sheet.comments, ...text.blocks(down(table, 'shapes'))];
    words ||= lines.length > 0;
    sheets.push([`# ${oneLine(name)}${hidden.has(value(table, 'style-name')) ? ' (hidden)' : ''}`, ...lines].join('\n'));
  }
  const names = [...wide];
  if (names.length) text.miss(`the columns after the first 100 in ${names.slice(0, 3).map((name) => `"${name}"`).join(' and ')}${names.length > 3 ? ` and ${names.length - 3} more sheets` : ''}`);
  if (document.cut) text.miss(TOO_LONG);
  // The line has room for 500 letters. What does not fit is counted.
  let fit = 0;
  for (let room = 460; fit < sizes.length && room >= sizes[fit]!.length; fit += 1) room -= sizes[fit]!.length + 2;
  return withAbout([...document.about, ['Sheets', [...sizes.slice(0, fit), ...(fit < sizes.length ? [`and ${sizes.length - fit} more`] : [])].join(', ')], ...text.about], words ? sheets.join('\n\n') : '');
}
