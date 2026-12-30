// Mirrors apps/mobile/lib/features/calendar/widgets/calendar_search_results.dart and data/models/calendar_event_deduplication.dart

import { foldSearchText } from '../shared/searchText';
import {
  getCalendarEventPlace,
  type CalendarEvent,
  type ProjectedCalendarEvent,
} from './types';
import { compareWallDateTimes } from './wall-time';

export type CalendarSearchFilter = 'all' | 'allDay' | 'timed';

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function normalizeFingerprintText(value: string | null): string {
  if (value === null) return '';
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function deduplicateCalendarEvents(
  events: readonly CalendarEvent[]
): CalendarEvent[] {
  const seenIds = new Set<string>();
  const seenFingerprints = new Set<string>();
  const unique: CalendarEvent[] = [];

  for (const event of events) {
    if (seenIds.has(event.id)) continue;
    seenIds.add(event.id);

    const startUs =
      event.startAt !== null ? String(event.startAt.getTime() * 1000) : 'null';
    const endUs =
      event.endAt !== null ? String(event.endAt.getTime() * 1000) : 'null';
    const color = event.color?.trim().toLowerCase() ?? 'null';
    const fingerprint = [
      normalizeFingerprintText(event.title),
      normalizeFingerprintText(event.description),
      normalizeFingerprintText(getCalendarEventPlace(event)),
      startUs,
      endUs,
      color,
    ].join('|');

    if (seenFingerprints.has(fingerprint)) continue;
    seenFingerprints.add(fingerprint);
    unique.push(event);
  }

  return unique;
}

export function searchCalendarEvents(
  events: readonly ProjectedCalendarEvent[],
  query: string,
  filter: CalendarSearchFilter = 'all'
): ProjectedCalendarEvent[] {
  const normalizedQuery = foldSearchText(query);
  const matched = events.filter((item) => {
    if (item.wallStart === null) return false;
    switch (filter) {
      case 'all':
        break;
      case 'allDay':
        if (!item.isAllDay) return false;
        break;
      case 'timed':
        if (item.isAllDay) return false;
        break;
      default:
        return assertNever(filter);
    }
    if (normalizedQuery.length === 0) return true;
    const fields: readonly (string | null)[] = [
      item.event.title,
      getCalendarEventPlace(item.event),
      item.event.description,
    ];
    return fields.some(
      (field) =>
        field !== null && foldSearchText(field).includes(normalizedQuery)
    );
  });

  return matched.sort((a, b) => {
    if (a.wallStart === null || b.wallStart === null) return 0;
    return compareWallDateTimes(a.wallStart, b.wallStart);
  });
}
