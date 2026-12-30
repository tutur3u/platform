import type { TaskFailure } from '../data/task-api';
import type { TaskFormState } from '../state/task-form-controller';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../l10n';

/** These say themselves what became of the change. */
const outcomes = {
  unconfirmed: 'taskUnconfirmed',
  idUnavailable: 'taskIdUnavailable',
  descriptionKept: 'taskDescriptionKept',
  boardChanged: 'taskBoardChanged',
} as const;

const reasons: Record<
  Exclude<TaskFailure, keyof typeof outcomes>,
  MessageKey
> = {
  signInAgain: 'connectedSessionEnded',
  forbidden: 'taskForbidden',
  rateLimited: 'connectedTooMany',
  offline: 'taskOffline',
  unavailable: 'connectedUnavailable',
  malformed: 'connectedUnreadable',
  securityCheck: 'taskCheckNeeded',
  gone: 'taskGone',
  full: 'taskFull',
  refused: 'taskRefused',
  noList: 'taskNoOpenList',
  // Nobody sees it: the screen that asked is closed.
  stopped: 'connectedUnavailable',
};

/** Why a task could not be read. */
export function taskReason(failure: TaskFailure, locale: Locale): string {
  const m = getMessages(locale);
  return failure in outcomes
    ? m[outcomes[failure as keyof typeof outcomes]]
    : m[reasons[failure as keyof typeof reasons]];
}

/** What became of a change that did not go through as asked. */
export function taskProblem(
  problem: NonNullable<TaskFormState['failure']>,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (problem in outcomes) {
    return m[outcomes[problem as keyof typeof outcomes]];
  }
  return formatMessage(m.taskNotSaved, {
    reason: taskReason(problem as TaskFailure, locale),
  });
}
