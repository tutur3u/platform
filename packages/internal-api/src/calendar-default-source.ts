import type { CalendarSourceOption } from './calendar';

export interface CalendarDefaultSourceResponse {
  defaultSource: CalendarSourceOption;
  /** The stored default can no longer be used; `defaultSource` stands in. */
  defaultUnavailable?: true;
  options: CalendarSourceOption[];
}
