import type { TaskFailure } from '../data/task-api';
import { subtaskMessages } from '../features/tasks/subtaskMessages';
import type { BoardState } from '../state/board-controller';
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
  noDoneList: 'taskNoDoneList',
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
  locale: Locale,
  template: 'taskNotSaved' | 'taskNotMoved' = 'taskNotSaved'
): string {
  const m = getMessages(locale);
  if (problem in outcomes) {
    return m[outcomes[problem as keyof typeof outcomes]];
  }
  return formatMessage(m[template], {
    reason: taskReason(problem as TaskFailure, locale),
  });
}

/** Why a task did not move to another list. */
export const boardProblem = (
  problem: NonNullable<BoardState['problem']>,
  locale: Locale
): string =>
  problem === 'movedElsewhere'
    ? getMessages(locale).taskMovedElsewhere
    : problem === 'listClosed'
      ? getMessages(locale).taskListClosed
      : taskProblem(problem, locale, 'taskNotMoved');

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

/** What to know about the subtasks besides what is on the screen. */
export function subtasksNotice(
  { load, failure, family, busy, left }: SubtasksState,
  locale: Locale,
  onRetry: () => Promise<void>
) {
  const m = getMessages(locale);
  // Back does nothing during a change.
  if (busy) return { text: m.taskSavingWait };
  if (load === 'loading' && !family) return { text: m.commonLoading };
  return load === 'failed' && failure
    ? {
        text: formatMessage(subtaskMessages[locale].loadFailed, {
          reason: taskReason(failure, locale),
        }),
        onRetry: () => void onRetry(),
      }
    : left
      ? {
          text: left.created
            ? formatMessage(subtaskMessages[locale].left, { title: left.title })
            : m.taskMaybeCreated,
        }
      : undefined;
}
