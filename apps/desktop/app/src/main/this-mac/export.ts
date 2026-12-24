import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync, readSync, rmSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { Db } from './database.ts';
import { writeWhole } from './disk.ts';
import {
  COLUMNS,
  type Event,
  type Kind,
  type Store,
  type Task,
} from './store.ts';

export const EXPORT_KIND = 'tuturuuu-this-mac';
export const EXPORT_VERSION = 1;

const TABLES = [
  ['list', 'lists'],
  ['task', 'tasks'],
  ['event', 'events'],
] as const;

/** `jsonl` can come back; the others are for other programs. */
export type ExportKind = 'jsonl' | keyof typeof exportAs;
export const exportAs = {
  ics: (store: Store) => calendarText(store.all('event')),
  csv(store: Store) {
    const names = new Map(store.lists().map(({ id, name }) => [id, name]));
    const listName = (list: string) => names.get(list) ?? '';
    return tableText(
      store
        .all('task')
        .map((task) => ({ ...task, listName: listName(task.list) }))
    );
  },
};

/** One line of the file for one row. Only what `import.ts` knows how to read. */
function line(kind: Kind, row: Record<string, unknown>, ids?: string[]) {
  const names = [
    'id',
    ...COLUMNS[kind],
    'created_at',
    'changed_at',
    'deleted_at',
  ];
  const entry = Object.fromEntries(names.map((name) => [name, row[name]]));
  if (kind !== 'event') entry.position = row.position;
  if (row.state === 'moved') entry.moved = true;
  if (ids && ids.length > 0) entry.ids = ids;
  return JSON.stringify({ [kind]: entry });
}

/** Everything in the place, the trash included: one entry on each line. */
export function exportText(db: Db, at: Date): string {
  const lines: string[] = [];
  const ids = new Map<string, string[]>();
  for (const { id, list } of db
    .prepare('SELECT id, list FROM list_ids ORDER BY id')
    .all() as { id: string; list: string }[]) {
    const known = ids.get(list);
    // Added to the same array: a copy for each ID would take half a minute.
    if (known) known.push(id);
    else ids.set(list, [id]);
  }
  for (const [kind, table] of TABLES)
    for (const row of db
      .prepare(`SELECT * FROM ${table} ORDER BY created_at, id`)
      .all() as Record<string, unknown>[])
      lines.push(
        line(kind, row, kind === 'list' ? ids.get(String(row.id)) : undefined)
      );
  for (const move of db.prepare('SELECT * FROM moves ORDER BY change').all())
    lines.push(JSON.stringify({ move }));
  const head = {
    kind: EXPORT_KIND,
    version: EXPORT_VERSION,
    made: at.toISOString(),
    // A file that was cut off is recognised by this.
    lines: lines.length,
  };
  return `${[JSON.stringify(head), ...lines].join('\n')}\n`;
}

/** The moments of an event for other programs, always with a fixed format. */
const stamp = (at: number) =>
  new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '');
const day = (date: string, add = 0) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + add * 86_400_000)
    .toISOString()
    .slice(0, 10)
    .replaceAll('-', '');

const escaped = (text: string) =>
  text.replace(/[\\;,]/g, '\\$&').replaceAll('\n', '\\n');

/** At most 75 bytes on a line, and no character is cut in half. */
function folded(content: string): string {
  const lines: string[] = [];
  let current = '';
  let size = 0;
  for (const character of content) {
    const bytes = Buffer.byteLength(character);
    if (size + bytes > 75) {
      lines.push(current);
      current = ' ';
      size = 1;
    }
    current += character;
    size += bytes;
  }
  return [...lines, current].join('\r\n');
}

/** Events that aren't in the trash, for other calendars. */
export function calendarText(events: Event[]): string {
  const lines = events.flatMap((event) => [
    'BEGIN:VEVENT',
    `UID:${event.id}`,
    `DTSTAMP:${stamp(event.changed_at)}`,
    ...(event.first !== null && event.last !== null
      ? [
          `DTSTART;VALUE=DATE:${day(event.first)}`,
          // The first day after it, as the format wants it.
          `DTEND;VALUE=DATE:${day(event.last, 1)}`,
        ]
      : [
          `DTSTART:${stamp(event.start ?? 0)}`,
          `DTEND:${stamp(event.end ?? 0)}`,
        ]),
    `SUMMARY:${escaped(event.title)}`,
    ...(event.description ? [`DESCRIPTION:${escaped(event.description)}`] : []),
    ...(event.location ? [`LOCATION:${escaped(event.location)}`] : []),
    'END:VEVENT',
  ]);
  return `${[
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tuturuuu//This Mac//EN',
    ...lines,
    'END:VCALENDAR',
  ]
    .map(folded)
    .join('\r\n')}\r\n`;
}

/** No spreadsheet may take a text for a formula. */
function cell(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  const safe = /^[=+\-@\t\n\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Tasks that aren't in the trash, for spreadsheets. */
export function tableText(tasks: (Task & { listName: string })[]): string {
  const time = (at: number | null) =>
    at === null ? null : new Date(at).toISOString();
  const rows = tasks.map((task) => [
    task.name,
    task.description,
    task.listName,
    task.priority,
    time(task.start),
    time(task.end),
    time(task.completed),
  ]);
  const head = [
    'name',
    'description',
    'list',
    'priority',
    'start',
    'end',
    'completed',
  ];
  // The mark at the start tells spreadsheets that this is UTF-8.
  return `\ufeff${[head, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

const mark = (text: string | Buffer) =>
  createHash('sha256').update(text).digest('hex');

/**
 * Reads the new file back before it takes its name. If that fails, or `check`
 * throws, an older export of this name is still there.
 */
export function saveExport(
  path: string,
  text: string,
  check?: (file: string) => void
): void {
  // In a folder of the person's own, so the name must not hit another file.
  const partial = `${path}.${randomUUID()}.partial`;
  try {
    writeWhole(path, text, partial, () => {
      if (markOf(partial) !== mark(text))
        throw new Error('The export could not be read back');
      check?.(partial);
    });
  } finally {
    rmSync(partial, { force: true });
  }
}

function markOf(path: string): string {
  const hash = createHash('sha256');
  const file = openSync(path, 'r');
  try {
    const part = Buffer.alloc(1 << 20);
    for (let size = 1; size > 0;) {
      size = readSync(file, part);
      hash.update(part.subarray(0, size));
    }
  } finally {
    closeSync(file);
  }
  return hash.digest('hex');
}

/** The lines of a file, without holding all of it in memory. */
export function* linesOf(path: string, longest: number): Generator<string> {
  const file = openSync(path, 'r');
  try {
    const decoder = new StringDecoder('utf8');
    const part = Buffer.alloc(1 << 20);
    let rest = '';
    for (let size = 1; size > 0;) {
      size = readSync(file, part);
      const lines = (rest + decoder.write(part.subarray(0, size))).split('\n');
      rest = lines.pop() ?? '';
      yield* lines;
      if (rest.length > longest) throw new Error('A line is too long');
    }
    rest += decoder.end();
    if (rest !== '') yield rest;
  } finally {
    closeSync(file);
  }
}
