import type { TaskFailure } from '../data/task-api';
import { subtaskMessages } from '../features/tasks/subtaskMessages';
import type { SubtasksState } from '../state/subtasks-controller';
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

/** What became of a change to the subtasks. */
export function subtasksProblem(
  problem: SubtasksState['problem'],
  locale: Locale
): string | null {
  if (!problem) return null;
  return problem.unlinked
    ? formatMessage(subtaskMessages[locale].unlinked, {
        reason: taskReason(problem.failure, locale),
      })
    : taskProblem(problem.failure, locale);
}

/** Why the subtasks are not on the screen, or not up to date. */
export function subtasksNotice(
  { load, failure, family }: SubtasksState,
  locale: Locale,
  onRetry: () => Promise<void>
) {
  if (load === 'loading') {
    return family ? undefined : { text: getMessages(locale).commonLoading };
  }
  return failure
    ? {
        text: formatMessage(subtaskMessages[locale].loadFailed, {
          reason: taskReason(failure, locale),
        }),
        onRetry: () => void onRetry(),
      }
    : undefined;
}
