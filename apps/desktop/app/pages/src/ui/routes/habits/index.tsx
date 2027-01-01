import { Archive, CalendarDays, ChevronLeft, ChevronRight, Plus, Sprout } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { isArchived } from '../../../../../src/shared/habit-plan';
import { localDay, shiftDay } from '../../../../../src/shared/habits';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { useMinute } from '../../relative-times';
import { wordsFor } from './amounts';
import { ArchivedDialog } from './archive-dialogs';
import { DayDialog } from './day-dialog';
import { GardenCard } from './garden-card';
import { HabitList } from './list';
import { OtherList } from './other-list';
import { PlanDialog } from './plan-dialog';
import { Today } from './today';
import { useHabits } from './use-habits';

export { HabitRow } from './row';

export function HabitsPage() {
  useMinute();
  const { language } = useI18n();
  const t = wordsFor(language);
  const { book, guest, local, other, send, error, busy, failed, retry } = useHabits();
  const today = localDay(new Date());
  const [picked, pick] = useState('');
  const day = picked && picked <= today ? picked : today;
  const [creating, create] = useState(false);
  const [isChoosing, choosing] = useState(false);
  const dates = Array.from({ length: 7 }, (_, index) => shiftDay(day, index - 6));
  const [isArchive, showArchive] = useState(false);
  const active = book?.habits.filter((habit) => !isArchived(habit)) ?? [];
  const archived = (book?.habits.length ?? 0) - active.length;
  function choose(value: string) {
    if (value >= '1900-01-01' && value <= today) pick(value === today ? '' : value);
  }
  return (
    <Page className="@container mx-auto max-w-6xl space-y-4" steady>
      {guest && (
        <p className="text-muted-foreground text-sm" role="status">
          {t.signIn}
        </p>
      )}
      {other && <OtherList local={local} />}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={t.previous}
            disabled={day <= '1900-01-01'}
            onClick={() => choose(shiftDay(day, -1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-haspopup="dialog"
            aria-label={`${t.chooseDay}: ${showDate(day, language)}`}
            onClick={() => choosing(true)}
          >
            <CalendarDays aria-hidden="true" />
            {day === today && `${t.today}, `}
            {showDate(day, language)}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t.next}
            disabled={day === today}
            onClick={() => choose(shiftDay(day, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
        <Button data-habits-add="" disabled={!book} aria-haspopup="dialog" onClick={() => create(true)}>
          <Plus aria-hidden="true" />
          {t.create}
        </Button>
      </header>
      {failed && (
        <div role="alert">
          {t.unavailable} <Button onClick={() => retry()}>{t.retry}</Button>
        </div>
      )}
      {error && <p role="alert">{error === 'full' ? t.full : t.error}</p>}
      {book && (
        <div aria-busy={busy} className="min-w-0 space-y-4">
          <Today
            book={book}
            day={day}
            send={send}
            back={() => pick('')}
            choose={() => choosing(true)}
          />
          {!book.rewardsOff && <GardenCard book={book} today={today} />}
          <HabitList book={book} habits={active} day={day} dates={dates} of={String(local)} send={send} />
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-muted-foreground text-xs">
              {local ? t.onlyHere : `${t.account} · ${t.local}`}
            </p>
            {!!archived && (
              <Button
                size="sm"
                variant="ghost"
                aria-haspopup="dialog"
                onClick={() => showArchive(true)}
              >
                <Archive aria-hidden="true" />
                {t.archived} ({archived})
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => send({ type: 'rewards', enabled: !!book.rewardsOff })}
            >
              <Sprout aria-hidden="true" />
              {book.rewardsOff ? t.showGarden : t.hideGarden}
            </Button>
          </div>
        </div>
      )}
      {isChoosing && <DayDialog day={day} pick={choose} close={() => choosing(false)} />}
      {book && creating && <PlanDialog send={send} close={() => create(false)} />}
      {book && isArchive && (
        <ArchivedDialog book={book} send={send} close={() => showArchive(false)} />
      )}
    </Page>
  );
}
