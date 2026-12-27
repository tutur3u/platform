import { LumenError } from '../errors';
import { BIRTHDAY, parseBirthday } from './birthday';
import { repeatRecord } from './repeat-records';
import { type Field, LIMITS, parseRecord, type RecordData } from './fields';

const currencies = new Set<string>(Intl.supportedValuesOf('currency'));
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function invalid(detail: string): never {
  throw new LumenError('invalid_record', 400, detail);
}

/** Apply the built-in schema at the same boundary for single and bulk writes. `stored` is the record as it is saved now: a value in it that does not fit may stay. */
export function desktopRecord(id: string, fields: Field[], input: unknown, previous?: RecordData, stored?: RecordData): RecordData {
  const parsed = parseRecord(fields, input, stored);
  if (id === 'default-tasks') {
    // Older editors toggle only done. A status-aware editor writes both fields.
    const reopened = previous?.done === true && parsed.done === false && parsed.status === 'done';
    parsed.status = parsed.done ? 'done' : reopened ? 'todo' : parsed.status ?? 'todo';
    parsed.done = parsed.status === 'done';
  }
  if (id === 'default-contacts' && typeof parsed.birthday === 'string' && parsed.birthday !== previous?.birthday
      && fields.some(field => field.key === BIRTHDAY.key && field.type === 'text')) {
    parsed.birthday = parseBirthday(parsed.birthday) ?? invalid('Birthday: write a day and month, such as 4 May or 1990-05-04');
  }
  if (id === 'default-events') {
    const { start_date: start, end_date: end, start_time: from, end_time: to } = parsed;
    if (typeof start !== 'string' || typeof end !== 'string' || start > end) invalid('Invalid date range');
    if (from !== null || to !== null) {
      if (typeof from !== 'string' || typeof to !== 'string' || !clock.test(from) || !clock.test(to)
          || (start === end && from >= to)) invalid('Invalid time range');
    }
  }
  if (id === 'default-transactions') {
    const { date, kind, currency, amount_minor: amount } = parsed;
    if (!date || !kind || typeof currency !== 'string' || !currencies.has(currency)) invalid('Invalid transaction');
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) invalid('Invalid minor units');
  }
  repeatRecord(id, fields, parsed, previous);
  // Never let a client introduce arbitrary keys. Keep historical data from the stored row.
  const result = { ...previous, ...parsed };
  if (Buffer.byteLength(JSON.stringify(result)) > LIMITS.recordBytes) invalid('Record is larger than 64 KiB');
  return result;
}
