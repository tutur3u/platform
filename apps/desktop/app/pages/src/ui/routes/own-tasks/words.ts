import {
  clock,
  daysBetween,
  hasDueTime,
  shortDate,
} from '../../../../../src/page/dates';
import type { useI18n } from '../../i18n';
import { NotDone, type TaskRow } from './calls';

type I18n = Pick<ReturnType<typeof useI18n>, 't' | 'language'>;

/** Why something was not done, in the person's language. */
export const reasonOf = (error: unknown, t: I18n['t']): string =>
  t(`ownTasks.why.${error instanceof NotDone ? error.why : 'failed'}`);

/** At the end of a row: when it is due, or when it was done. */
export function dueText(
  { completed, end }: Pick<TaskRow, 'completed' | 'end'>,
  { t, language }: I18n,
  now: Date
): string {
  // Done, and nobody knows since when.
  if (completed === 0) return '';
  if (completed !== null) {
    const at = new Date(completed);
    const ago = daysBetween(at, now);
    if (ago === 0) return t('ownTasks.group.today');
    return ago === 1 ? t('ownTasks.yesterday') : shortDate(at, language, now);
  }
  if (end === null) return '';
  const at = new Date(end);
  if (daysBetween(now, at) !== 0) return shortDate(at, language, now);
  return hasDueTime(end) ? clock(at) : t('ownTasks.group.today');
}

export function deletedText(
  at: number,
  { t, language }: I18n,
  now: Date
): string {
  if (at === 0) return '';
  const day = new Date(at);
  const ago = daysBetween(day, now);
  if (ago === 0) return t('ownTasks.deletedToday');
  if (ago === 1) return t('ownTasks.deletedYesterday');
  return t('ownTasks.deletedOn', { date: shortDate(day, language, now) });
}
