import { useMemo } from 'react';
import { useDates } from '../../components/date-text';
import { useI18n } from '../../i18n';
import { dateAge, dateLocale } from '../../lib/dates';

/** The two date texts Explorer needs beside DateText: a month for a group, and a moment short enough for the header. */
export function useShortDates() {
  const { language } = useI18n();
  const dates = useDates();
  return useMemo(() => ({
    month: (value: string) => {
      const text = new Date(`${value}-15T12:00`).toLocaleDateString(dateLocale(language), { month: 'long', year: 'numeric' });
      return text.charAt(0).toLocaleUpperCase(language) + text.slice(1);
    },
    /** How long ago, or the exact time when relative times are turned off in Settings. */
    moment: (value: number) => dates.relative ? dateAge(value, language, 'minutes') ?? '' : dates.exact(value, 'minutes'),
  }), [language, dates]);
}
