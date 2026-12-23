import { birthdayField, birthdayOf, nextBirthday } from '../../../domain/birthday';
import { repeatIn } from '../../../domain/repeat-records';
import type { Collection, StoredRecord } from '../../types';
import { type Column, dayText } from '../explorer-query';
import { taskFields } from '../records';

/** One day of a repeating record, as the calendar reads it. */
export interface RepeatDay { id: string; collectionId: string; day: string; end: string }
export interface Upcoming { record: StoredRecord; day: string; end: string; time: string }

const EVENTS = 'default-events';
/** The date that a repeat of these collections stands for. */
const REPEATING: Record<string, string> = { [EVENTS]: 'start_date', 'default-tasks': 'due_date' };

/** Fields with a day in them, the ones people plan with before when a record was changed or added. */
export const dayColumns = (collection: Collection, columns: Column<StoredRecord>[]) =>
  columns.filter((column) => !column.key.startsWith('_') && (column.kind === 'date' || column.key === birthdayField(collection.fields)?.key));

/** Whether the days of repeating records are needed as well. */
export const hasRepeats = (collection: Collection, date: string) => REPEATING[collection.id] === date;

/** What falls between two days, the next first. An event that goes on is still coming up, and a finished task is not. */
export function upcoming(collection: Collection, rows: StoredRecord[], column: Column<StoredRecord>, repeats: RepeatDay[], from: string, to: string): Upcoming[] {
  const tasks = taskFields(collection.fields);
  const left = rows.filter((record) => !tasks || record.data[tasks.done.key] !== true);
  const byId = new Map(left.map((record) => [record.id, record]));
  const birthday = column.key === birthdayField(collection.fields)?.key;
  const events = collection.id === EVENTS && column.key === 'start_date';
  const found = new Map<string, Upcoming>();
  const add = (record: StoredRecord, day: string, end: string) => {
    if (!day || day > to || end < from) return;
    found.set(`${record.id} ${day}`, { record, day, end, time: events && typeof record.data.start_time === 'string' ? record.data.start_time : '' });
  };
  for (const record of left) {
    // The first day of a series says nothing about its next one.
    if (events && repeatIn(collection.id, record.data)) continue;
    const born = birthday ? birthdayOf(record.data[column.key]) : null;
    const day = birthday ? born ? nextBirthday(born, from).date : '' : dayText(column.read(record));
    const last = events ? dayText(record.data.end_date as string | null) : '';
    add(record, day, last > day ? last : day);
  }
  if (hasRepeats(collection, column.key)) for (const item of repeats) {
    const record = item.collectionId === collection.id ? byId.get(item.id) : undefined;
    if (record) add(record, item.day, item.end);
  }
  return [...found.values()].sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time));
}
