import type { RequestFailure } from '../../data/workspace-requests';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type {
  Loaded,
  SaveProblem,
} from '../../state/account-settings-controller';
import type { ScreenStateGateProps } from '../../ui';
import { changeProblem, readProblem } from '../requestMessages';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// These answers are about the account, not about a workspace or a record.
const read = {
  forbidden: 'connectedUnavailable',
  gone: 'connectedUnavailable',
} as const;
const change = { forbidden: 'taskRefused', gone: 'taskRefused' } as const;

/** Why something about the account could not be read. */
export const accountReadProblem = (failure: RequestFailure, locale: Locale) =>
  readProblem(failure, locale, read);

/** Why a change to the account was not saved. */
export function accountChangeProblem(
  { failure, retryAfter }: SaveProblem,
  locale: Locale
): string {
  if (failure !== 'rateLimited' || !retryAfter) {
    return changeProblem(failure, locale, change);
  }
  const m = getMessages(locale);
  const [text, unit] =
    retryAfter > DAY
      ? [m.accountRetryDays, DAY]
      : retryAfter > HOUR
        ? [m.accountRetryHours, HOUR]
        : [m.accountRetryMinutes, MINUTE];
  const count = Math.ceil(retryAfter / unit);
  return formatMessage(m.taskNotSaved, {
    reason: formatMessage(text, { count }, locale),
  });
}

/** What a page of the account shows until its content is there. */
export function accountGate(
  { load, failure, value }: Loaded<unknown>,
  onRetry: () => void,
  locale: Locale
): Omit<ScreenStateGateProps, 'children'> {
  const m = getMessages(locale);
  const reason = failure ? accountReadProblem(failure, locale) : undefined;
  return {
    status: value ? 'ready' : load === 'failed' ? 'error' : 'loading',
    offline: failure === 'offline',
    hasSavedContent: value !== null,
    // The gate itself says offline, and the shell an ended session.
    errorBanner:
      value && failure !== 'offline' && failure !== 'signInAgain'
        ? reason
        : null,
    onRetry,
    labels: {
      loading: m.commonLoading,
      emptyTitle: m.commonSomethingWentWrong,
      errorTitle: m.commonSomethingWentWrong,
      errorDescription: reason,
      retryLabel: m.commonRetry,
      offlineTitle: m.screenOfflineTitle,
      offlineDescription: m.screenOfflineDescription,
      noPermissionTitle: m.screenNoPermissionTitle,
      noPermissionDescription: m.screenNoPermissionDescription,
    },
  };
}
