import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import {
  type Action, type Book, type Habit, type Preset,
  localDay, shiftDay, streak, totals,
} from '../../../../../src/shared/habits';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { useMinute } from '../../relative-times';
import { rewards } from '../../../../../src/shared/habit-garden';
import { Garden } from './garden';
import { useHabits } from './use-habits';
import { en, vi } from './words';

type Send = (action: Action) => Promise<boolean>;
function useWords() {
  return useI18n().language === 'vi' ? vi : en;
}

function Create({ send }: { send: Send }) {
  const t = useWords();
  const [kind, setKind] = useState<'check' | 'count' | 'time'>('check');
  return (
    <Disclosure className="rounded-xl border p-4 text-sm">
      <DisclosureTitle className="cursor-pointer font-medium">{t.create}</DisclosureTitle>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        if (await send({ type: 'create', name: String(data.get('name')), kind,
          goal: kind === 'check' ? 1 : Number(data.get('goal')) })) {
          form.reset();
          setKind('check');
          form.closest('details')?.removeAttribute('open');
        }
      }}>
        <label>{t.name}<Input name="name" required maxLength={60} placeholder={t.example} /></label>
        <fieldset className="space-y-1">
          <legend>{t.kind}</legend>
          {(['check', 'count', 'time'] as const).map((item) => (
            <Button key={item} type="button" size="sm" aria-pressed={item === kind}
              variant={item === kind ? 'default' : 'ghost'} onClick={() => setKind(item)}>
              {t[item]}
            </Button>
          ))}
        </fieldset>
        {kind !== 'check' && <label>{t.goal}
          <Input name="goal" type="number" min={1} max={kind === 'time' ? 1440 : 999999}
            required placeholder="1" />
        </label>}
        <Button type="submit">{t.create}</Button>
      </form>
    </Disclosure>
  );
}

function Timer({ started, send }: { started: number | null; send: Send }) {
  const t = useWords();
  if (started === null) return (
    <Button size="sm" variant="outline" onClick={() => send({ type: 'start' })}>{t.start}</Button>
  );
  const elapsed = Math.floor((Date.now() - started) / 60000);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {elapsed < 0 || elapsed > 1440 ? <span>{t.timerLimit}</span> : (
        <Button size="sm" disabled={!elapsed} onClick={() => send({ type: 'stop' })}>
          {t.stop} · {elapsed} {t.minutes}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => send({ type: 'cancel' })}>{t.cancel}</Button>
    </div>
  );
}

export function HabitRow({ book, habit, day, send }: {
  book: Book; habit: Habit; day: string; send: Send;
}) {
  const { language } = useI18n();
  const t = useWords();
  const number = new Intl.NumberFormat(language);
  const { id, goal, step, kind } = habit;
  const label = habit.name ?? t[id as Preset];
  const unit = id === 'water' ? ' ml' : kind === 'time' ? ' ' + t.minutes : '';
  const days = totals(book, id);
  const total = days.get(day) ?? 0;
  const today = localDay(new Date());
  const check = kind === 'check';
  const rating = kind === 'rating';
  const set = (value: number) => send({ type: 'set', habit: id, day, value });
  const dates = Array.from({ length: 7 }, (_, index) => shiftDay(day, index - 6));
  return (
    <section aria-label={label} className="min-w-0 space-y-3 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-base wrap-anywhere">{label}</h2>
        <span className="text-muted-foreground text-xs">{t.streak} · {book.streaks?.[id] ?? streak(days, goal, today)}</span>
      </div>
      <div aria-live="polite" className="font-medium text-xl tabular-nums">
        {rating && !total ? t.rate : check ? (total ? t.done : '—') :
          number.format(total) + ' / ' + number.format(rating ? 5 : goal) + unit}
      </div>
      <div className="grid grid-cols-7 gap-1" aria-label={t.week} role="group">
        {dates.map((date) => {
          const value = days.get(date) ?? 0;
          const caption = new Date(date + 'T12:00:00').toLocaleDateString(language, { weekday: 'short' });
          return (
            <div key={date} className="space-y-1 text-center text-xs" title={date}>
              <div className="text-muted-foreground">{caption}</div>
              <div className={value >= goal ? 'rounded-md bg-primary py-1 text-primary-foreground' : 'rounded-md bg-muted py-1'}>
                <span className="sr-only">{date} </span>{value || '–'}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {rating ? [1, 2, 3, 4, 5].map((value) => (
          <Button key={value} size="sm" variant={value === total ? 'default' : 'outline'}
            aria-pressed={value === total} disabled={value === total} onClick={() => set(value)}>{value}</Button>
        )) : (
          <Button size="sm" disabled={check && !!total} onClick={() => send({ type: 'add', habit: id, day })}>
            {check ? t.done : '+' + number.format(step) + unit}
          </Button>
        )}
        {days.has(day) && (
          <Button size="sm" variant="ghost" onClick={() => send({ type: 'undo', habit: id, day })}>{t.undo}</Button>
        )}
      </div>
      {id === 'focus' && day === today && <Timer started={book.started} send={send} />}
      {!check && !rating && (
        <Disclosure>
          <DisclosureTitle className="cursor-pointer text-muted-foreground">{t.edit}</DisclosureTitle>
          <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const value = Number(new FormData(form).get('total'));
            if (value === total || await set(value)) form.closest('details')?.removeAttribute('open');
          }}>
            <label>{t.total}{unit}
              <Input key={total} type="number" name="total" min={0} max={kind === 'time' ? 1440 : 999999}
                defaultValue={total} placeholder="0" required />
            </label>
            <Button type="submit" size="sm">{t.save}</Button>
          </form>
        </Disclosure>
      )}
    </section>
  );
}

export function HabitsPage() {
  useMinute();
  const t = useWords();
  const { book, send, error, busy, failed, retry } = useHabits();
  const today = localDay(new Date());
  const [picked, pick] = useState('');
  const day = picked && picked <= today ? picked : today;
  return (
    <Page className="@container mx-auto max-w-5xl space-y-5" steady>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><PageTitle>{t.title}</PageTitle>
          <p className="text-muted-foreground text-sm">{t.local}</p>
        </div>
        <div className="flex items-end gap-2">
          <label className="text-sm">{t.date}
            <Input type="date" min="1900-01-01" max={today} value={day}
              onChange={(event) => pick(event.target.value === today ? '' : event.target.value)} />
          </label>
          <Button variant="outline" onClick={() => pick('')}>{t.today}</Button>
        </div>
      </header>
      {failed && <div role="alert">{t.unavailable} <Button onClick={() => retry()}>{t.retry}</Button></div>}
      {error && <p role="alert">{t.error}</p>}
      {book && <fieldset disabled={busy} className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Create send={send} />
          <label data-focus-frame="" className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!book.rewardsOff}
              onChange={(event) => send({ type: 'rewards', enabled: event.target.checked })} />
            {t.garden}
          </label>
        </div>
        {!book.rewardsOff && <Garden xp={rewards(book)} />}
        <div className="grid gap-4 @2xl:grid-cols-2">
          {book.habits.map((habit) => (
            <HabitRow key={habit.id + day} book={book} habit={habit} day={day} send={send} />
          ))}
        </div>
      </fieldset>}
    </Page>
  );
}
