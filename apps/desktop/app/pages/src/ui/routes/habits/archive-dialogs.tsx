import { ArchiveRestore } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { isArchived } from '../../../../../src/shared/habit-plan';
import type { Book, Habit } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { nameOf, wordsFor } from './amounts';
import { HabitDialog } from './dialog';
import type { Send } from './log-dialog';

export function ArchiveDialog({
  book,
  habit,
  send,
  close,
  from,
}: {
  book: Book;
  habit: Habit;
  send: Send;
  close: () => void;
  from?: Element | null;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [problem, explain] = useState('');
  const timing = habit.id === 'focus' && book.started !== null;
  return (
    <HabitDialog
      title={`${t.archive}: ${nameOf(habit, language)}`}
      description={timing ? t.archiveTimer : t.archiveHint}
      close={close}
      from={from}
      action={t.archive}
      problem={problem}
      submit={
        timing
          ? undefined
          : async () => {
              if (await send({ type: 'archive', habit: habit.id })) close();
              else explain(t.error);
            }
      }
    />
  );
}

export function ArchivedDialog({
  book,
  send,
  close,
}: {
  book: Book;
  send: Send;
  close: () => void;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [problem, explain] = useState('');
  const habits = book.habits.filter(isArchived);
  return (
    <HabitDialog title={t.archived} description={t.archivedHint} close={close} problem={problem}>
      {habits.length ? (
        <ul className="divide-y">
          {habits.map((habit) => (
            <li key={habit.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1 basis-32">
                <span className="block font-medium wrap-anywhere">{nameOf(habit, language)}</span>
                <span className="block text-muted-foreground text-xs">
                  {t.since} {showDate(habit.pauses?.at(-1)?.from ?? '', language)}
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`${t.restore}: ${nameOf(habit, language)}`}
                onClick={async () => {
                  // The last one closes the list, so the keyboard isn't left on nothing.
                  if (!(await send({ type: 'restore', habit: habit.id }))) explain(t.error);
                  else if (habits.length === 1) close();
                }}
              >
                <ArchiveRestore aria-hidden="true" />
                {t.restore}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t.noArchived}</p>
      )}
    </HabitDialog>
  );
}
