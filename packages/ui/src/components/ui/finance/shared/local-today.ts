import { format } from 'date-fns';

/** Today's date (yyyy-MM-dd) in the person's own time zone. */
export function localToday() {
  return format(new Date(), 'yyyy-MM-dd');
}
