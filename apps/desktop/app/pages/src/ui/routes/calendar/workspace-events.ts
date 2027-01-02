import type { ListedEvent } from '../../../../../src/page/api';
import type { Text } from '../../../../../src/page/text';
import type { Read, Row, Source } from '../../../../../src/shared/places/contract';

const colours = ['GRAY', 'RED', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE',
  'PURPLE', 'PINK', 'INDIGO', 'CYAN'] as const;

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function list(rows: Row[]) {
  const zone = localZone();
  return rows.map(row => listed(row, zone));
}

export function listed({ id, fields, kind, inTrash }: Row, zone = localZone()): ListedEvent {
  const { start, end, title, location, colour, origin } = fields;
  if (inTrash || kind !== 'event' || typeof title !== 'string' ||
      typeof location !== 'string' || typeof start !== 'number' ||
      typeof end !== 'number' || !Number.isFinite(start) ||
      !Number.isFinite(end) || start > end) throw new Error('Unexpected event');
  return {
    id, title, location, start, end, first: null, last: null,
    colour: colours.find(value => value === colour) ?? 'GRAY',
    zone,
    ...(typeof origin === 'string' && { origin }),
    created_at: 0, changed_at: 0, deleted_at: null,
  };
}

export function reason(result: Exclude<Read<unknown>, { is: 'here' }>, t: Text) {
  if (result.is === 'gone') return t.calendarGone;
  switch (result.why) {
    case 'no-access': return t.calendarDenied;
    case 'sign-in': return t.calendarSignIn;
    case 'offline': return t.calendarOffline;
    case 'stopped': return t.calendarStopped;
    case 'damaged': return t.calendarDamaged;
    case 'too-new': return t.calendarTooNew;
    default: return t.eventsUnavailable;
  }
}

const period = (from: number, to: number) => ({
  from: new Date(from).toISOString(), to: new Date(to).toISOString(),
});

export async function previousEvents(source: Source, from: number, to: number) {
  if (!source.before || source.place.is !== 'workspace') return null;
  try {
    const answer = await source.before({ list: 'events', given: period(from, to) });
    if (!answer || !('rows' in answer.value) || answer.value.next !== null) return null;
    return { at: answer.at, events: list(answer.value.rows) };
  } catch {
    return null;
  }
}

export async function eventsIn(source: Source, from: number, to: number, t: Text) {
  try {
    if (source.place.is !== 'workspace') return t.eventsUnavailable;
    const result = await source.list('events', period(from, to));
    if (result.is !== 'here') return reason(result, t);
    if (result.value.next !== null) return t.eventsUnavailable;
    return list(result.value.rows);
  } catch {
    return t.eventsUnavailable;
  }
}
