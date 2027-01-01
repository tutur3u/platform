import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { RequestFailure } from '../../data/workspace-requests';
import type { HabitEntryFailure } from '../../state/habit-entry-controller';
import { changeProblem, readProblem } from '../requestMessages';

/** What a person can change about a refused read is only the phone's date. */
const read = { gone: 'habitGone', refused: 'habitsCheckDate' } as const;
const habitChange = {
  gone: 'habitGone',
  conflict: 'habitChangedElsewhere',
} as const;
const change = {
  gone: 'habitEntryGone',
  conflict: 'habitsEntryWaits',
} as const;

export function habitReadProblem(
  failure: HabitEntryFailure,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (failure === 'dayTaken') return m.habitsDayTaken;
  if (failure === 'notKept') return m.habitsNotKept;
  if (failure === 'entryChanged') return m.habitsEntryChanged;
  return readProblem(failure, locale, read);
}

/** What became of a change to the habit itself. */
export const habitChangeProblem = (
  failure: RequestFailure,
  locale: Locale
): string => changeProblem(failure, locale, habitChange);

/** Why an archived habit did not come back. */
export const habitRestoreProblem = (
  failure: RequestFailure,
  locale: Locale
): string =>
  changeProblem(failure, locale, { conflict: 'habitChangedElsewhere' });

/** What became of an entry that was not saved. */
export function entryChangeProblem(
  failure: HabitEntryFailure,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (failure === 'entryChanged') return m.habitsEntryChanged;
  return failure === 'dayTaken' || failure === 'notKept'
    ? formatMessage(m.taskNotSaved, {
        reason: failure === 'notKept' ? m.habitsNotKept : m.habitsDayTaken,
      })
    : changeProblem(failure, locale, change);
}
