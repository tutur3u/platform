import type { TaskFailure } from '../data/task-api';
import type { TaskProblem } from '../state/tasks-controller';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../l10n';

const reasons: Record<Exclude<TaskFailure, 'unconfirmed'>, MessageKey> = {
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
  return getMessages(locale)[
    failure === 'unconfirmed' ? 'taskUnconfirmed' : reasons[failure]
  ];
}

/** What became of a change that did not go through as asked. */
export function taskProblem(problem: TaskProblem, locale: Locale): string {
  const m = getMessages(locale);
  if (problem === 'notAssigned') return m.taskNotAssigned;
  if (problem === 'maybeCreated') return m.taskMaybeCreated;
  if (problem === 'unconfirmed') return m.taskUnconfirmed;
  return formatMessage(m.taskNotSaved, {
    reason: taskReason(problem, locale),
  });
}
