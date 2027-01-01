/** What the person chose; `auto` leaves it to the phone. */
export type TimeFormatPreference = 'auto' | '12h' | '24h';

export const parseTimeFormatPreference = (
  value: unknown
): TimeFormatPreference =>
  value === '12h' || value === '24h' ? value : 'auto';
