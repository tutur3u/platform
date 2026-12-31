import type { RequestFailure } from '../data/workspace-requests';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../l10n';
import type { LoadState } from '../state/tasks-controller';
import type { ScreenStatus } from '../ui';

const reasons: Record<RequestFailure, MessageKey> = {
  signInAgain: 'connectedSessionEnded',
  forbidden: 'connectedForbidden',
  notEnabled: 'habitsNotEnabled',
  rateLimited: 'connectedTooMany',
  offline: 'connectedOffline',
  unavailable: 'connectedUnavailable',
  malformed: 'connectedUnreadable',
  unconfirmed: 'connectedNotConfirmed',
  securityCheck: 'taskCheckNeeded',
  gone: 'connectedGone',
  conflict: 'taskRefused',
  refused: 'taskRefused',
  // Nobody sees it: the screen that asked is closed.
  stopped: 'connectedUnavailable',
};

/** A failed load never looks like an empty list. */
export function screenStatus(
  load: LoadState,
  failure: RequestFailure | null,
  hasContent: boolean
): ScreenStatus {
  if (failure === 'forbidden') return 'no-permission';
  if (hasContent) return 'ready';
  if (load === 'loading') return 'loading';
  return load === 'failed' ? 'error' : 'ready';
}

/** A feature's own words for some of the failures. */
export type RequestWords = Partial<Record<RequestFailure, MessageKey>>;

/** Why something could not be read. */
export const readProblem = (
  failure: RequestFailure,
  locale: Locale,
  words: RequestWords = {}
): string => getMessages(locale)[words[failure] ?? reasons[failure]];

/** What became of a change that did not go through. */
export function changeProblem(
  failure: RequestFailure,
  locale: Locale,
  words: RequestWords = {}
): string {
  const reason = readProblem(failure, locale, {
    forbidden: 'taskForbidden',
    ...words,
  });
  if (failure === 'unconfirmed') return reason;
  return formatMessage(getMessages(locale).taskNotSaved, { reason });
}
