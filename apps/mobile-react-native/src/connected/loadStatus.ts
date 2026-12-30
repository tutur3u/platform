import type { ApiFailure } from '../data/account-api';
import { getMessages, type Locale, type MessageKey } from '../l10n';
import type { LoadState } from '../state/tasks-controller';
import type { ScreenStatus } from '../ui';

const failureText: Record<ApiFailure, MessageKey> = {
  signInAgain: 'connectedSessionEnded',
  forbidden: 'connectedForbidden',
  rateLimited: 'connectedTooMany',
  unavailable: 'connectedUnavailable',
  offline: 'connectedOffline',
  malformed: 'connectedUnreadable',
};

export const failureLine = (failure: ApiFailure | null, locale: Locale) =>
  failure ? getMessages(locale)[failureText[failure]] : undefined;

/** A failed load never looks like an empty list. */
export function screenStatus(
  load: LoadState,
  failure: ApiFailure | null,
  hasContent: boolean
): ScreenStatus {
  if (failure === 'forbidden') return 'no-permission';
  if (hasContent) return 'ready';
  if (load === 'loading') return 'loading';
  return load === 'failed' ? 'error' : 'ready';
}
