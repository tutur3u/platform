import type { ConsentAgeBand } from './types';

/** Self sign-up age: Law 91/2025 and Decree 330/2026 require guardian consent below 16. */
export const SELF_SIGNUP_MINIMUM_AGE = 16;
/** Below this age only organisation-managed accounts are allowed (COPPA, PDPC). */
export const GUARDIAN_FLOW_MINIMUM_AGE = 13;
export const ADULT_AGE = 18;
/** Oldest plausible date of birth accepted by the gate. */
export const MAXIMUM_PLAUSIBLE_AGE = 120;

export interface CalendarDate {
  day: number;
  month: number;
  year: number;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidCalendarDate(date: CalendarDate): boolean {
  const { day, month, year } = date;
  if (![day, month, year].every(Number.isInteger)) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/** Calendar date in a time zone, used as "today" for age arithmetic. */
export function calendarDateInZone(
  instant: Date,
  timeZone = 'Asia/Ho_Chi_Minh'
): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: 'numeric',
    month: 'numeric',
    timeZone,
    year: 'numeric',
  }).formatToParts(instant);
  const read = (type: 'day' | 'month' | 'year') =>
    Number(parts.find((part) => part.type === type)?.value);
  return { day: read('day'), month: read('month'), year: read('year') };
}

/**
 * Completed years between a date of birth and today. A 29 February birthday
 * counts as reached on 1 March in non-leap years. Returns null for an invalid,
 * future or implausible date.
 */
export function completedYears(
  dateOfBirth: CalendarDate,
  today: CalendarDate
): number | null {
  if (!isValidCalendarDate(dateOfBirth) || !isValidCalendarDate(today)) {
    return null;
  }
  let age = today.year - dateOfBirth.year;
  const birthdayPassed =
    today.month > dateOfBirth.month ||
    (today.month === dateOfBirth.month && today.day >= dateOfBirth.day);
  if (!birthdayPassed) age -= 1;
  if (age < 0 || age > MAXIMUM_PLAUSIBLE_AGE) return null;
  return age;
}

export function ageBandForAge(age: number): ConsentAgeBand {
  if (age >= ADULT_AGE) return 'adult';
  if (age >= SELF_SIGNUP_MINIMUM_AGE) return 'minor_16_17';
  if (age >= GUARDIAN_FLOW_MINIMUM_AGE) return 'guardian_required';
  return 'under_13';
}

/** Bands that may complete self sign-up today. */
export function canSelfConsent(band: ConsentAgeBand): boolean {
  return band === 'adult' || band === 'minor_16_17';
}

/** Lowest age a band guarantees, for purpose age limits. */
export function minimumAgeForBand(band: ConsentAgeBand): number {
  switch (band) {
    case 'adult':
      return ADULT_AGE;
    case 'minor_16_17':
      return SELF_SIGNUP_MINIMUM_AGE;
    case 'guardian_required':
      return GUARDIAN_FLOW_MINIMUM_AGE;
    case 'under_13':
      return 0;
  }
}

export function isConsentAgeBand(value: unknown): value is ConsentAgeBand {
  return (
    value === 'adult' ||
    value === 'minor_16_17' ||
    value === 'guardian_required' ||
    value === 'under_13'
  );
}
