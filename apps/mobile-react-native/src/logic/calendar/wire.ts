// Mirrors apps/mobile/lib/data/models/calendar_event.dart, calendar_recurrence.dart, data/repositories/calendar_repository.dart, and calendar_series_repository.dart

import {
  asFlexibleInt,
  asNullableString,
  expectRecord,
  isRecord,
  requireStringField,
} from '../shared/json';
import { parseTimestampStrict } from '../shared/timestamp';
import type {
  CalendarEvent,
  CalendarRecurrenceAnchor,
  CalendarRecurrenceEndType,
  CalendarRecurrenceFrequency,
  CalendarRecurrenceRule,
  CalendarRecurrenceScope,
  CalendarRecurrenceWeekday,
  CalendarSeriesOccurrence,
  MonthDayOverflow,
  NativeCalendarSeries,
} from './types';

export interface CreateCalendarEventRequest {
  readonly title: string;
  readonly startAt: Date;
  readonly endAt: Date;
  readonly description?: string | null;
  readonly location?: string | null;
  readonly color?: string | null;
  readonly requestId?: string;
}

export interface UpdateCalendarEventRequest {
  readonly title?: string;
  readonly description?: string;
  readonly location?: string;
  readonly startAt?: Date;
  readonly endAt?: Date;
  readonly color?: string;
}

export interface MutateCalendarSeriesRequest {
  readonly delete: boolean;
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly scope: CalendarRecurrenceScope;
  readonly originalStartLocal: string;
  readonly event?: Readonly<Record<string, unknown>>;
  readonly rule?: CalendarRecurrenceRule;
  readonly anchor?: CalendarRecurrenceAnchor;
}

function normalizeLocation(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseFrequency(raw: unknown): CalendarRecurrenceFrequency {
  switch (raw) {
    case 'daily':
    case 'weekly':
    case 'monthly':
    case 'yearly':
      return raw;
    default:
      throw new Error(
        `CalendarRecurrenceRule: invalid frequency "${String(raw)}"`
      );
  }
}

function parseEndType(raw: unknown): CalendarRecurrenceEndType {
  if (raw === null || raw === undefined) return 'never';
  switch (raw) {
    case 'never':
      return 'never';
    case 'count':
      return 'count';
    case 'until':
      return 'until';
    default:
      throw new Error(
        `CalendarRecurrenceRule: invalid end.type "${String(raw)}"`
      );
  }
}

function parseOverflow(raw: unknown): MonthDayOverflow | null {
  if (raw === 'skip' || raw === 'last-day') return raw;
  return null;
}

function parseWeekdayCode(raw: unknown): CalendarRecurrenceWeekday | null {
  switch (raw) {
    case 'MO':
    case 'TU':
    case 'WE':
    case 'TH':
    case 'FR':
    case 'SA':
    case 'SU':
      return raw;
    default:
      return null;
  }
}

const TEXT_FIELDS = ['title', 'description', 'location'] as const;
/** The shortest stored text: one character with its nonce and tag. */
const MIN_ENCRYPTED_LENGTH = 40;

/** The stored form of encrypted text, by the same rule as the server's. */
function looksEncrypted(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length >= MIN_ENCRYPTED_LENGTH &&
    value.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/u.test(value)
  );
}

/**
 * An event is still marked as encrypted when the server had no key for it. A
 * key that does not fit leaves the mark off and the stored text in the field.
 */
function hasUnreadableText(obj: Readonly<Record<string, unknown>>): boolean {
  return (
    obj['is_encrypted'] === true ||
    TEXT_FIELDS.some((field) => looksEncrypted(obj[field]))
  );
}

/** Any of these fields marks an event of a connected calendar. */
function parseConnection(
  obj: Readonly<Record<string, unknown>>
): Pick<CalendarEvent, 'connectedTo' | 'externalCalendarId'> {
  const provider = asNullableString(obj['provider']);
  const google = asNullableString(obj['google_calendar_id']);
  const externalCalendarId =
    asNullableString(obj['external_calendar_id']) || google || null;
  if (provider === 'google' || provider === 'microsoft') {
    return { connectedTo: provider, externalCalendarId };
  }
  const connectedTo = google ? 'google' : externalCalendarId ? 'other' : null;
  return { connectedTo, externalCalendarId };
}

export function parseCalendarEvent(raw: unknown): CalendarEvent {
  const source = expectRecord(raw, 'CalendarEvent.fromJson');
  const textUnreadable = hasUnreadableText(source);
  const obj = textUnreadable
    ? { ...source, title: null, description: null, location: null }
    : source;
  return {
    id: requireStringField(obj, 'id', 'CalendarEvent.fromJson'),
    title: asNullableString(obj['title']),
    description: asNullableString(obj['description']),
    location: normalizeLocation(obj['location']),
    startAt: parseTimestampStrict(obj['start_at'], 'CalendarEvent.start_at'),
    endAt: parseTimestampStrict(obj['end_at'], 'CalendarEvent.end_at'),
    color: asNullableString(obj['color']),
    sourceColor: asNullableString(obj['_calendarColor']),
    sourceCalendarId: asNullableString(obj['source_calendar_id']),
    provider: asNullableString(obj['provider']),
    ...parseConnection(obj),
    schedulingMetadata: isRecord(obj['scheduling_metadata'])
      ? { ...obj['scheduling_metadata'] }
      : null,
    wsId: asNullableString(obj['ws_id']),
    createdAt: parseTimestampStrict(
      obj['created_at'],
      'CalendarEvent.created_at'
    ),
    isAllDayOverride: null,
    ...(textUnreadable && { textUnreadable }),
  };
}

export function parseCalendarRecurrenceRule(
  raw: unknown
): CalendarRecurrenceRule {
  const obj = expectRecord(raw, 'CalendarRecurrenceRule.fromJson');
  const end = isRecord(obj['end']) ? obj['end'] : {};
  let weekdays: CalendarRecurrenceWeekday[] | null = null;
  if (Array.isArray(obj['weekdays'])) {
    weekdays = [];
    for (const item of obj['weekdays']) {
      const code = parseWeekdayCode(item);
      if (code !== null) weekdays.push(code);
    }
  }
  return {
    frequency: parseFrequency(obj['frequency']),
    interval: asFlexibleInt(obj['interval']) ?? 1,
    timeZone: requireStringField(
      obj,
      'timeZone',
      'CalendarRecurrenceRule.fromJson'
    ),
    weekStartsOn: asNullableString(obj['weekStartsOn']),
    weekdays,
    monthDay: asFlexibleInt(obj['monthDay']),
    monthDayOverflow: parseOverflow(obj['monthDayOverflow']),
    weekIndex: asFlexibleInt(obj['weekIndex']),
    month: asFlexibleInt(obj['month']),
    endType: parseEndType(end['type']),
    count: asFlexibleInt(end['count']),
    until: asNullableString(end['date']),
  };
}

export function parseCalendarRecurrenceAnchor(
  raw: unknown
): CalendarRecurrenceAnchor {
  const obj = expectRecord(raw, 'CalendarRecurrenceAnchor.fromJson');
  return {
    startLocal: requireStringField(
      obj,
      'startLocal',
      'CalendarRecurrenceAnchor'
    ),
    endLocal: requireStringField(obj, 'endLocal', 'CalendarRecurrenceAnchor'),
    allDay: obj['allDay'] === true,
  };
}

export function parseNativeCalendarSeries(raw: unknown): NativeCalendarSeries {
  const obj = expectRecord(raw, 'NativeCalendarSeries.fromJson');
  const payload = isRecord(obj['payload']) ? obj['payload'] : {};
  const revision = asFlexibleInt(obj['revision']);
  if (revision === null) {
    throw new Error('NativeCalendarSeries.fromJson: missing revision');
  }
  return {
    id: requireStringField(obj, 'id', 'NativeCalendarSeries.fromJson'),
    revision,
    rule: parseCalendarRecurrenceRule(obj['rule']),
    anchor: parseCalendarRecurrenceAnchor(obj['anchor']),
    title: asNullableString(payload['title']) ?? '',
    description: asNullableString(payload['description']) ?? '',
    location: asNullableString(payload['location']),
    color: asNullableString(payload['color']),
    isProviderSeries: isRecord(obj['providerSource']),
  };
}

export function parseCalendarSeriesOccurrence(
  raw: unknown
): CalendarSeriesOccurrence {
  const obj = expectRecord(raw, 'CalendarSeriesOccurrence.fromJson');
  const baseEvent = parseCalendarEvent(obj);
  const revision = asFlexibleInt(obj['seriesRevision']);
  if (revision === null) {
    throw new Error(
      'CalendarSeriesOccurrence.fromJson: missing seriesRevision'
    );
  }
  return {
    event: {
      ...baseEvent,
      isAllDayOverride:
        typeof obj['is_all_day'] === 'boolean' ? obj['is_all_day'] : null,
    },
    seriesId: requireStringField(
      obj,
      'seriesId',
      'CalendarSeriesOccurrence.fromJson'
    ),
    seriesRevision: revision,
    originalStartLocal: requireStringField(
      obj,
      'originalStartLocal',
      'CalendarSeriesOccurrence.fromJson'
    ),
    rule: parseCalendarRecurrenceRule(obj['recurrence']),
    isException: obj['isException'] === true,
    isProviderSeries: isRecord(obj['providerSource']),
  };
}

export function buildCreateCalendarEventBody(
  input: CreateCalendarEventRequest
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: input.title,
    description: input.description ?? null,
    start_at: input.startAt.toISOString(),
    end_at: input.endAt.toISOString(),
    color: input.color ?? null,
  };
  if (input.location !== null && input.location !== undefined) {
    body['location'] = input.location;
  }
  if (input.requestId !== undefined) {
    body['requestId'] = input.requestId;
  }
  return body;
}

export function buildUpdateCalendarEventBody(
  input: UpdateCalendarEventRequest
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (input.title !== undefined) body['title'] = input.title;
  if (input.description !== undefined) body['description'] = input.description;
  if (input.location !== undefined) body['location'] = input.location;
  if (input.startAt !== undefined)
    body['start_at'] = input.startAt.toISOString();
  if (input.endAt !== undefined) body['end_at'] = input.endAt.toISOString();
  if (input.color !== undefined) body['color'] = input.color;
  return body;
}

export function buildRecurrenceRuleBody(
  rule: CalendarRecurrenceRule
): Record<string, unknown> {
  const end: Record<string, unknown> =
    rule.endType === 'never'
      ? { type: 'never' }
      : rule.endType === 'count'
        ? { type: 'count', count: rule.count }
        : { type: 'until', date: rule.until };

  const body: Record<string, unknown> = {
    version: 1,
    frequency: rule.frequency,
    interval: rule.interval,
    timeZone: rule.timeZone,
    end,
  };
  if (rule.weekStartsOn !== null) body['weekStartsOn'] = rule.weekStartsOn;
  if (rule.weekdays !== null) body['weekdays'] = [...rule.weekdays];
  if (rule.monthDay !== null) body['monthDay'] = rule.monthDay;
  if (rule.monthDayOverflow !== null) {
    body['monthDayOverflow'] = rule.monthDayOverflow;
  }
  if (rule.weekIndex !== null) body['weekIndex'] = rule.weekIndex;
  if (rule.month !== null) body['month'] = rule.month;
  return body;
}

export function buildRecurrenceAnchorBody(
  anchor: CalendarRecurrenceAnchor
): Record<string, unknown> {
  return {
    startLocal: anchor.startLocal,
    endLocal: anchor.endLocal,
    allDay: anchor.allDay,
  };
}

export function buildCreateCalendarSeriesBody(input: {
  readonly requestId: string;
  readonly rule: CalendarRecurrenceRule;
  readonly anchor: CalendarRecurrenceAnchor;
  readonly event: Readonly<Record<string, unknown>>;
}): Record<string, unknown> {
  return {
    requestId: input.requestId,
    rule: buildRecurrenceRuleBody(input.rule),
    anchor: buildRecurrenceAnchorBody(input.anchor),
    event: { ...input.event },
  };
}

export function buildMutateCalendarSeriesBody(
  input: MutateCalendarSeriesRequest
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    requestId: input.requestId,
    expectedRevision: input.expectedRevision,
    scope: input.scope,
    originalStartLocal: input.originalStartLocal,
  };
  if (!input.delete && input.event !== undefined) {
    body['event'] = { ...input.event };
  }
  if (!input.delete && input.rule !== undefined && input.scope !== 'this') {
    body['rule'] = buildRecurrenceRuleBody(input.rule);
  }
  if (!input.delete && input.anchor !== undefined) {
    body['anchor'] = buildRecurrenceAnchorBody(input.anchor);
  }
  return body;
}
