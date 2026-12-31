import type { RequestFailure } from '../../data/workspace-requests';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { changeProblem, readProblem } from '../requestMessages';

/** What became of a change to a note. */
export const noteChangeProblem = (
  failure: RequestFailure,
  locale: Locale
): string =>
  changeProblem(failure, locale, { gone: 'noteGone', conflict: 'noteChanged' });

/** What became of a note that was to be deleted. */
export function noteDeleteProblem(
  failure: RequestFailure,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (failure === 'unconfirmed') return m.noteDeleteUnconfirmed;
  return formatMessage(m.noteNotDeleted, {
    reason: readProblem(failure, locale, {
      forbidden: 'taskForbidden',
      conflict: 'noteCheckFirst',
    }),
  });
}
