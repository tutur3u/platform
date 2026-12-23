import type { NumberLook, TableCell, TableSheet } from '../../previews/table-types';
import { normalized } from '../../domain/unicode';
import { dateLocale, showDate } from './dates';

const bare = (text: string) => normalized(text, 'NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();

/** How the cells of a sheet are written in one language. One formatter for each look, because making them is slow. */
export function cellWriter(looks: readonly NumberLook[], language: string) {
  const formats = looks.map(({ digits, grouped }) => new Intl.NumberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: grouped }));
  const number = ([value, at]: Extract<TableCell, unknown[]>) => {
    const { before, after } = looks[at]!;
    return `${value < 0 ? '-' : ''}${before}${/\p{L}$/u.test(before) ? ' ' : ''}${formats[at]!.format(Math.abs(value))}${after && !/^[%‰°]/.test(after) ? ' ' : ''}${after}`;
  };
  const time = new Intl.DateTimeFormat(dateLocale(language), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  /** A file knows no time zone, so the clock shows what stands there. */
  const date = (text: string) => {
    const [day = '', clock] = text.split(/[ T]/);
    const moment = clock ? Date.parse(`${day}T${clock}Z`) : 0;
    return `${showDate(day, language)}${clock ? `, ${Number.isFinite(moment) ? time.format(moment) : clock}` : ''}`;
  };
  return (cell: TableCell, dated: boolean) => typeof cell !== 'string' ? number(cell) : dated && cell ? date(cell) : cell;
}

/** The words of every row, kept as long as its sheet, so typing in the filter stays quick. */
const kept = new WeakMap<TableSheet, { language: string; texts: string[]; plain: string[] }>();
function wordsOf(sheet: TableSheet, language: string, write: ReturnType<typeof cellWriter>) {
  const known = kept.get(sheet);
  if (known?.language === language) return known;
  const texts = sheet.rows.map((row) => normalized(row.map((cell, column) => typeof cell === 'string' && sheet.columns[column]?.kind !== 'date' ? cell
    : `${write(cell, true)} ${typeof cell === 'string' ? cell : cell[0]}`).join('\n').toLowerCase()));
  const made = { language, texts, plain: [] };
  kept.set(sheet, made);
  return made;
}

export interface Order { column: number; down: boolean }

/** The places of the rows that hold every word, in the order asked for. Empty cells are last either way. */
export function arrange(sheet: TableSheet, words: string, order: Order | undefined, language: string, write: ReturnType<typeof cellWriter>): number[] {
  const wanted = words.trim().split(/\s+/).filter(Boolean);
  // Words typed without accents find those with them, not the other way round.
  const exact = wanted.map((word) => bare(word) !== normalized(word.toLowerCase(), 'NFD'));
  const looked = wanted.map((word, index) => exact[index] ? normalized(word.toLowerCase()) : bare(word));
  const places: number[] = [];
  const found = looked.length ? wordsOf(sheet, language, write) : undefined;
  for (const index of sheet.rows.keys()) {
    if (found) {
      if (!looked.every((word, at) => exact[at] ? found.texts[index]!.includes(word) : (found.plain[index] ??= bare(found.texts[index]!)).includes(word))) continue;
    }
    places.push(index);
  }
  if (!order) return places;
  const compare = new Intl.Collator(language, { numeric: true, sensitivity: 'base' }).compare;
  const cell = (place: number) => sheet.rows[place]![order.column] ?? '';
  return places.sort((left, right) => {
    const [a, b] = [cell(left), cell(right)];
    if (a === '' || b === '') return Number(a === '') - Number(b === '') || left - right;
    const [first, second] = [typeof a === 'string', typeof b === 'string'];
    // Numbers come before words, as in Excel.
    const by = !first && !second ? (a as [number, number])[0] - (b as [number, number])[0] : first !== second ? Number(first) - Number(second) : compare(a as string, b as string);
    return (order.down ? -by : by) || left - right;
  });
}

const WIDTHS = [[6, 'w-14'], [10, 'w-20'], [15, 'w-28'], [22, 'w-40'], [34, 'w-60']] as const;
/** One width for a column from its name and its first rows, so it stays while the rows go by. */
export function columnWidth(sheet: TableSheet, column: number, write: ReturnType<typeof cellWriter>) {
  const dated = sheet.columns[column]!.kind === 'date';
  const lengths = sheet.rows.slice(0, 200).map((row) => write(row[column] ?? '', dated).length).sort((a, b) => a - b);
  // One long value among many short ones does not make the column wide.
  const most = Math.max((sheet.columns[column]!.name.length || 8) + 2, lengths[Math.floor(lengths.length * 0.95)] ?? 0);
  return WIDTHS.find(([letters]) => most <= letters)?.[1] ?? 'w-80';
}
