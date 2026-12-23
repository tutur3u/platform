/** The colours the server knows, for lists and events. */
export const COLOURS = [
  'GRAY',
  'RED',
  'BLUE',
  'GREEN',
  'YELLOW',
  'ORANGE',
  'PURPLE',
  'PINK',
  'INDIGO',
  'CYAN',
] as const;
export const LIST_STATES = [
  'not_started',
  'active',
  'review',
  'done',
  'closed',
] as const;
export const PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;

export type Colour = (typeof COLOURS)[number];
export type ListState = (typeof LIST_STATES)[number];
export type Priority = (typeof PRIORITIES)[number];

export type ListFields = {
  name: string;
  status: ListState;
  colour: Colour;
};
/** Times are milliseconds since 1970, as in the rest of the app. */
export type TaskFields = {
  name: string;
  description: string;
  list: string;
  priority: Priority | null;
  start: number | null;
  end: number | null;
  completed: number | null;
};
export type EventFields = {
  title: string;
  description: string;
  colour: Colour;
  location: string;
  /** All day: the first and the last date. Otherwise null. */
  first: string | null;
  last: string | null;
  /** With a time: two moments. Otherwise null. */
  start: number | null;
  end: number | null;
  /** The time zone it was planned in, such as "Asia/Ho_Chi_Minh". */
  zone: string;
};

/** Refused before anything is written. The field tells the screen where. */
export class NotAllowed extends Error {
  readonly field: string;
  constructor(field: string, why: string) {
    super(`${field}: ${why}`);
    this.field = field;
  }
}

const LONGEST = {
  listName: 255,
  taskName: 1024,
  taskDescription: 100_000,
  eventTitle: 255,
  eventDescription: 10_000,
  location: 1024,
  zone: 64,
};
/** From the year 1 to 9999: JavaScript and the server both know these. */
const LATEST = Date.UTC(9999, 11, 31);
const EARLIEST = -62_135_596_800_000;

/**
 * Line breaks and tabs stay; other control characters go and half characters
 * are repaired. So a text at most doubles in the export.
 */
export function cleanText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .toWellFormed();
}

type Given = Record<string, unknown>;

function text(given: Given, field: string, longest: number, empty: boolean) {
  const value = given[field];
  if (typeof value !== 'string') throw new NotAllowed(field, 'not a text');
  if (value.length > 4 * longest) throw new NotAllowed(field, 'too long');
  const clean = cleanText(value);
  if (clean.length > longest) throw new NotAllowed(field, 'too long');
  if (!empty && clean.trim() === '') throw new NotAllowed(field, 'empty');
  return clean;
}

function oneOf<T extends string>(
  given: Given,
  field: string,
  allowed: readonly T[]
): T {
  const found = allowed.find((value) => value === given[field]);
  if (found === undefined) throw new NotAllowed(field, 'not known');
  return found;
}

function time(given: Given, field: string): number | null {
  const value = given[field];
  if (value === null) return null;
  if (
    !Number.isSafeInteger(value) ||
    Number(value) < EARLIEST ||
    Number(value) > LATEST
  )
    throw new NotAllowed(field, 'not a time');
  return Number(value);
}

function date(given: Given, field: string): string {
  const value = given[field];
  const match =
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00Z`)
      : null;
  if (
    !match ||
    Number.isNaN(match.getTime()) ||
    match.toISOString().slice(0, 10) !== value
  )
    throw new NotAllowed(field, 'not a date');
  return String(value);
}

function zone(given: Given): string {
  const value = text(given, 'zone', LONGEST.zone, false);
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
  } catch {
    throw new NotAllowed('zone', 'not known');
  }
  return value;
}

export const isId = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

export function listFields(given: Given): ListFields {
  return {
    name: text(given, 'name', LONGEST.listName, false).trim(),
    status: oneOf(given, 'status', LIST_STATES),
    colour: oneOf(given, 'colour', COLOURS),
  };
}

export function taskFields(given: Given): TaskFields {
  if (!isId(given.list)) throw new NotAllowed('list', 'not an ID');
  return {
    name: text(given, 'name', LONGEST.taskName, false),
    description: text(given, 'description', LONGEST.taskDescription, true),
    list: given.list,
    priority:
      given.priority === null ? null : oneOf(given, 'priority', PRIORITIES),
    start: time(given, 'start'),
    end: time(given, 'end'),
    completed: time(given, 'completed'),
  };
}

export function eventFields(given: Given): EventFields {
  const common = {
    title: text(given, 'title', LONGEST.eventTitle, true),
    description: text(given, 'description', LONGEST.eventDescription, true),
    colour: oneOf(given, 'colour', COLOURS),
    location: text(given, 'location', LONGEST.location, true),
    zone: zone(given),
  };
  const allDay = given.first !== null || given.last !== null;
  if (allDay) {
    if (given.start !== null || given.end !== null)
      throw new NotAllowed('start', 'an event is all day or has a time');
    const first = date(given, 'first');
    const last = date(given, 'last');
    if (last < first) throw new NotAllowed('last', 'before the first day');
    return { ...common, first, last, start: null, end: null };
  }
  const start = time(given, 'start');
  const end = time(given, 'end');
  if (start === null) throw new NotAllowed('start', 'missing');
  if (end === null) throw new NotAllowed('end', 'missing');
  // The server refuses an event without a length.
  if (end <= start) throw new NotAllowed('end', 'not after the start');
  return { ...common, first: null, last: null, start, end };
}

/** Names are compared as the server does. */
export const sameName = (name: string): string => name.trim().toLowerCase();
