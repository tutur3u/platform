import type {
  CalendarDay,
  CalendarRecurrenceEndType,
  CalendarRecurrenceFrequency,
  CalendarRecurrenceRule,
  CalendarRecurrenceWeekday,
  FirstDayIndex,
  FirstDayOfWeek,
  MonthDayOverflow,
  WallDateTime,
  WorkingLocationKind,
} from '../../logic/calendar/types';
import type { SorbetHueName } from '../../ui';
import type { CalendarEventItem, CalendarViewMode } from './types';

export type {
  CalendarDay,
  CalendarRecurrenceEndType,
  CalendarRecurrenceFrequency,
  CalendarRecurrenceRule,
  CalendarRecurrenceWeekday,
  FirstDayIndex,
  FirstDayOfWeek,
  MonthDayOverflow,
  WallDateTime,
  WorkingLocationKind,
};

export type CalendarFullViewMode = CalendarViewMode | 'year';

export type CalendarGuestRsvp =
  | 'pending'
  | 'accepted'
  | 'tentative'
  | 'declined';

export type CalendarRsvpAnswer = 'accepted' | 'tentative' | 'declined';

export type CalendarGuestFailureCode =
  | 'offline'
  | 'quota'
  | 'guestLimit'
  | 'denied'
  | 'unavailable'
  | 'failed';

export type CalendarGuestsPanelMode =
  | 'native'
  | 'provider-attendees'
  | 'provider-rsvp';

export interface CalendarNativeGuest {
  readonly id: string;
  readonly email: string;
  readonly displayName?: string | null;
  readonly isOrganizer?: boolean;
  readonly rsvp: CalendarGuestRsvp;
  readonly invited?: boolean;
}

export interface CalendarProviderAttendee {
  readonly email: string;
  readonly name?: string | null;
  readonly rsvp: CalendarGuestRsvp;
}

export interface CalendarGuestCandidate {
  readonly id: string;
  readonly isMember: boolean;
  readonly displayName?: string | null;
  readonly email?: string | null;
}

export type CalendarGuestInviteInput =
  | { readonly source: 'member'; readonly userId: string }
  | { readonly source: 'contact'; readonly contactId: string }
  | { readonly source: 'email'; readonly email: string };

export interface CalendarRecurrencePattern {
  readonly frequency: CalendarRecurrenceFrequency;
  readonly interval: number;
  readonly weekdays: readonly CalendarRecurrenceWeekday[];
  readonly byWeekday: boolean;
  readonly monthDay: number;
  readonly weekIndex: number;
  readonly month: number;
  readonly weekStartsOn: CalendarRecurrenceWeekday | null;
  readonly monthDayOverflow: MonthDayOverflow;
  readonly endType: CalendarRecurrenceEndType;
  readonly count: number;
  readonly until: WallDateTime | null;
}

export interface RecurrenceOccurrence {
  readonly dateKey: string;
  readonly wallStart: WallDateTime;
  readonly utcStartMs: number;
  readonly adjustedForDst: boolean;
}

export type CalendarConnectionProvider = 'google' | 'microsoft';

export interface CalendarConnectedAccount {
  readonly id: string;
  readonly provider: CalendarConnectionProvider;
  readonly displayName: string;
  readonly accountEmail?: string | null;
  readonly isActive?: boolean;
  readonly disconnectPending?: boolean;
}

export interface CalendarAccountConnection {
  readonly id: string;
  readonly accountId: string;
  readonly calendarName: string;
  readonly isEnabled: boolean;
  readonly tone?: SorbetHueName;
  readonly syncPending?: boolean;
}

export interface CalendarAllDayProgress {
  readonly currentDay: number;
  readonly totalDays: number;
}

export interface CalendarLongEventItem extends CalendarEventItem {
  readonly allDayProgress?: CalendarAllDayProgress | null;
  readonly workingLocationKind?: WorkingLocationKind | null;
}

export interface CalendarMonthCountDay {
  readonly dateKey: string;
  readonly dayNumber: string;
  readonly fullDateLabel: string;
  readonly isInFocusedMonth: boolean;
  readonly isToday?: boolean;
  readonly isSelected?: boolean;
  readonly events: readonly CalendarEventItem[];
}

export interface CalendarMonthStripDay {
  readonly dateKey: string;
  readonly dayNumber: string;
  readonly fullDateLabel: string;
  readonly isToday?: boolean;
  readonly isSelected?: boolean;
  readonly hasEvents: boolean;
  readonly isInFocusedMonth?: boolean;
}

export interface CalendarYearDay {
  readonly dateKey: string;
  readonly dayNumber: number;
  readonly fullDateLabel: string;
  readonly isToday?: boolean;
  readonly isSelected?: boolean;
  readonly eventTones: readonly SorbetHueName[];
}

export interface CalendarYearMonth {
  readonly year: number;
  readonly month: number;
  readonly monthLabel: string;
  readonly weekdayLabels: readonly string[];
  readonly cells: readonly (CalendarYearDay | null)[];
}

export interface CalendarSearchItem {
  readonly event: CalendarEventItem;
  readonly dateText: string;
  readonly timeText: string;
  readonly sortKey: number;
}
