import { LumenError } from '../errors';
import type { Field, RecordData } from './fields';
import { isRepeat, parseRepeat, type Repeat, REPEAT, REPEATS, repeatOf, within, writeRepeat } from './repeat';
import { addDays, after, fallsOn, onOrAfter, restart, startOn } from './repeat-dates';
import { readRepeat } from './repeat-words';

const EVENTS = 'default-events';
const invalid = (detail: string): never => { throw new LumenError('invalid_record', 400, detail); };
/** Today where the person is. */
export function localToday(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const time = (data: RecordData) => text(data.start_time)?.replace(':', '');

/** The repeat of a built-in task or event that has one Lumen can carry out. */
export const repeatIn = (collectionId: string, data: RecordData) => (REPEATS[collectionId] ? repeatOf(data[REPEAT.key]) : null);

/** Puts an event on another day and keeps how long it lasts. */
function placeEvent(data: RecordData, day: string) {
  const [start, end] = [text(data.start_date), text(data.end_date)];
  const days = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) : 0;
  data.start_date = day;
  data.end_date = addDays(day, Math.max(0, days));
}

/** What was typed or sent, as a repeat that starts on a real day. */
function read(typed: string, day: string, clock: string | undefined, today: string): Repeat {
  const found = parseRepeat(typed) ? { rule: typed, ask: undefined } : readRepeat(typed, today);
  if (found?.ask === 'lunar' || found?.ask === 'solar') invalid('Repeat: Lumen cannot follow the lunar calendar yet');
  // Without a day the record's own day says it. Any other question is for the person.
  const repeat = found?.rule && (!found.ask || found.ask === 'day') ? parseRepeat(found.rule) : null;
  if (!repeat) return invalid('Repeat: write how often, such as every 2 weeks, or a calendar rule such as FREQ=WEEKLY');
  // Stored lines come back with their own start and exceptions.
  if (repeat.start) return onOrAfter(repeat, repeat.start) ? { ...repeat, ...(clock && within(repeat) && { time: clock }) } : invalid('Repeat: there is no such day');
  return startOn(repeat, day, clock) ?? invalid('Repeat: there is no such day');
}

/**
 * The one place where a repeat meets its record. A task's due date is its next day, and marking it as done goes on to the
 * one after it. An event's start date is the first day of its series.
 */
export function repeatRecord(id: string, fields: Field[], data: RecordData, previous?: RecordData, today = localToday()) {
  const dayKey = REPEATS[id];
  if (!dayKey || !fields.some((field) => isRepeat({ id }, field))) return;
  const typed = text(data.repeat);
  if (!typed) return;
  const events = id === EVENTS;
  const day = text(data[dayKey]);
  const before = previous && repeatOf(previous.repeat);
  if (previous && typed === previous.repeat) {
    // Kept as it is when an import or another program left something Lumen cannot read.
    if (!before) return;
    if (events) {
      if (!day || (day === previous.start_date && data.start_time === previous.start_time)) return;
      // Moving the first day starts the series there, without the exceptions of the old one.
      const moved = day === previous.start_date ? { ...before, ...(within(before) && { time: time(data) }) } : restart(before, day, time(data));
      if (!moved) return invalid('Repeat: there is no such day');
      placeEvent(data, moved.start);
      data.repeat = writeRepeat(moved);
      return;
    }
    if (!day) return invalid('Repeat: a repeating task needs a due date. Remove the repeat first');
    const old = text(previous.due_date);
    if (data.done === true && previous.done !== true) finishTask(data, before, day, today);
    else if (old && old !== day) data.repeat = writeRepeat(moveOne(before, old, day));
    return;
  }
  const repeat = read(typed, day ?? today, events ? time(data) : undefined, today);
  if (events) {
    if (repeat.start !== day) placeEvent(data, repeat.start);
  } else if (!day || !(data.done === true || (typed.includes('DTSTART') && fallsOn(repeat, day)))) {
    data.due_date = onOrAfter(repeat, day && day > repeat.start ? day : repeat.start) ?? day ?? repeat.start;
  }
  data.repeat = writeRepeat(repeat);
}

/** Done for this time: the next day that has not passed, or really done when none is left. */
function finishTask(data: RecordData, repeat: Repeat, day: string, today: string) {
  const next = onOrAfter(repeat, day >= today ? addDays(day, 1) : today);
  data.repeat = writeRepeat({ ...tidy(repeat, day), done: today });
  if (!next) return;
  Object.assign(data, { due_date: next, status: 'todo', done: false });
}
/** Exceptions a task has passed say nothing any more. */
const tidy = (repeat: Repeat, day: string): Repeat => ({ ...repeat, skipped: repeat.skipped.filter((item) => item > day), moved: repeat.moved.filter((item) => item > day) });

function moveOne(repeat: Repeat, from: string, to: string): Repeat {
  // A day that was itself moved here is only moved on.
  const own = !repeat.moved.includes(from);
  const left = { ...repeat, skipped: [...(own ? [...repeat.skipped, from] : repeat.skipped)].filter((day) => day !== to), moved: repeat.moved.filter((day) => day !== from) };
  // Onto a day it already falls on, the two become one.
  return fallsOn(left, to) ? left : { ...left, moved: [...left.moved, to] };
}

/** Skips or moves one day of a repeat. The rest of the series stays as it is. */
export function changeOne(collectionId: string, data: RecordData, change: { act: 'skip' | 'move'; at: string; to?: string }): RecordData {
  const repeat = repeatIn(collectionId, data);
  if (!repeat || !fallsOn(repeat, change.at) && data.due_date !== change.at) throw new LumenError('record_changed', 409);
  const { act, at, to } = change;
  if (act === 'move' && (!to || to === at)) throw new LumenError('invalid_request');
  const changed = act === 'move' ? moveOne(repeat, at, to!)
    : { ...repeat, skipped: repeat.moved.includes(at) ? repeat.skipped : [...repeat.skipped, at], moved: repeat.moved.filter((day) => day !== at) };
  const next = { ...data, repeat: writeRepeat(changed) };
  if (collectionId === EVENTS) return next;
  if (act === 'move') return { ...next, due_date: to! };
  const later = after(changed, at);
  // The last one was skipped, so nothing is left to do.
  return later ? { ...next, due_date: later } : { ...next, status: 'done', done: true };
}

