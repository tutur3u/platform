import { classDay } from '@tuturuuu/utils/class-day';

type ClassDates = {
  ending_date?: string | null;
  starting_date?: string | null;
};

/**
 * The phone app sends a bearer token and no cookie. The Contacts proxy adds a
 * bearer token to signed-in web requests too, but those keep their cookies.
 */
export function isPhoneRequest(request: Request) {
  return (
    /^bearer /i.test(request.headers.get('authorization') ?? '') &&
    !request.headers.get('cookie')
  );
}

/**
 * Leaves out class dates that an older phone app sends back without a change.
 *
 * Those versions show a saved date as its UTC day and send both dates on every
 * save. A class the web form starts on 1 July in Vietnam is saved as 17:00 UTC
 * on 30 June, so renaming it there would move the start to 30 June.
 */
export function withoutUntouchedClassDates<T extends ClassDates>(
  sent: T,
  saved: ClassDates
): T {
  const isUntouched = (key: 'ending_date' | 'starting_date') => {
    const sentDate = sent[key];
    const savedDate = saved[key];
    if (!sentDate || !savedDate) return false;
    const shownDay = new Date(savedDate).toISOString().slice(0, 10);
    return Date.parse(sentDate) === Date.parse(`${shownDay}T00:00:00Z`);
  };
  const changed: ClassDates = { ...sent };
  if (isUntouched('starting_date')) delete changed.starting_date;
  if (isUntouched('ending_date')) delete changed.ending_date;
  return changed as T;
}

/** Whether the class would end before it starts once the change is saved. */
export function endsBeforeStart(
  change: ClassDates,
  saved: ClassDates,
  timezone: string | null | undefined
) {
  const dates = { ...saved, ...change };
  const start = classDay(dates.starting_date, timezone);
  const end = classDay(dates.ending_date, timezone);
  return !!start && !!end && end < start;
}
