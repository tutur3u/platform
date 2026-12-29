import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Droplet,
  Dumbbell,
  Flame,
  Moon,
  Pencil,
  Play,
  Plus,
  Smile,
  Sprout,
  Timer as Clock,
  Undo2,
  Utensils,
} from '@tuturuuu/icons/lucide';
import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useRef, useState } from 'react';
import {
  type Action,
  type Book,
  type Habit,
  type Preset,
  localDay,
  shiftDay,
  streak,
  totals,
} from '../../../../../src/shared/habits';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { useMinute } from '../../relative-times';
import { rewards } from '../../../../../src/shared/habit-garden';
import { Garden } from './garden';
import { useHabits } from './use-habits';
import { en, vi } from './words';

type Send = (action: Action) => Promise<boolean>;
function useWords() {
  return useI18n().language === 'vi' ? vi : en;
}

function Create({ send, close }: { send: Send; close: () => void }) {
  const t = useWords();
  const [kind, setKind] = useState<'check' | 'count' | 'time'>('check');
  return (
    <section className="rounded-xl border bg-card p-4 text-sm">
      <h2 className="font-semibold">{t.create}</h2>
      <form
        className="mt-3 flex flex-wrap items-end gap-3"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) close();
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          if (
            await send({
              type: 'create',
              name: String(data.get('name')),
              kind,
              goal: kind === 'check' ? 1 : Number(data.get('goal')),
            })
          ) {
            form.reset();
            setKind('check');
            close();
          }
        }}
      >
        <label>
          {t.name}
          <Input name="name" required maxLength={60} placeholder={t.example} />
        </label>
        <fieldset className="space-y-1">
          <legend>{t.kind}</legend>
          {(['check', 'count', 'time'] as const).map((item) => (
            <Button
              key={item}
              type="button"
              size="sm"
              aria-pressed={item === kind}
              variant={item === kind ? 'default' : 'ghost'}
              onClick={() => setKind(item)}
            >
              {t[item]}
            </Button>
          ))}
        </fieldset>
        {kind !== 'check' && (
          <label>
            {t.goal}
            <Input
              name="goal"
              type="number"
              min={1}
              max={kind === 'time' ? 1440 : 999999}
              required
              placeholder="1"
            />
          </label>
        )}
        <Button type="submit">{t.create}</Button>
        <Button type="button" variant="ghost" onClick={close}>
          {t.close}
        </Button>
      </form>
    </section>
  );
}

function Timer({
  started,
  send,
  compact,
}: {
  started: number | null;
  send: Send;
  compact?: boolean;
}) {
  const t = useWords();
  if (started === null)
    return (
      <Button
        size="sm"
        variant="outline"
        title={t.start}
        aria-label={t.start}
        onClick={() => send({ type: 'start' })}
      >
        {compact ? (
          <>
            <Play aria-hidden="true" />
            <span className="hidden @5xl:inline">{t.start}</span>
          </>
        ) : (
          t.start
        )}
      </Button>
    );
  const elapsed = Math.floor((Date.now() - started) / 60000);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {elapsed < 0 || elapsed > 1440 ? (
        <span>{t.timerLimit}</span>
      ) : (
        <Button size="sm" disabled={!elapsed} onClick={() => send({ type: 'stop' })}>
          {t.stop} · {elapsed} {t.minutes}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => send({ type: 'cancel' })}>
        {t.cancel}
      </Button>
    </div>
  );
}

const visuals = {
  water: [Droplet, 'bg-dynamic-blue/10 text-dynamic-blue'],
  meals: [Utensils, 'bg-dynamic-orange/10 text-dynamic-orange'],
  pushups: [Dumbbell, 'bg-dynamic-green/10 text-dynamic-green'],
  focus: [Clock, 'bg-dynamic-purple/10 text-dynamic-purple'],
  sleep: [Moon, 'bg-dynamic-indigo/10 text-dynamic-indigo'],
  mood: [Smile, 'bg-dynamic-pink/10 text-dynamic-pink'],
} as const;

const columns =
  'grid grid-cols-1 @sm:grid-cols-[minmax(0,1fr)_minmax(0,55%)] items-center gap-x-3 gap-y-2 px-3 @3xl:grid-cols-[minmax(0,1fr)_16rem_16rem] @5xl:grid-cols-[minmax(0,1fr)_20rem_19rem]';
const week = 'grid grid-cols-7 items-center justify-items-center text-xs tabular-nums';

export function HabitRow({
  book,
  habit,
  day,
  send,
  calendar,
}: {
  calendar?: string[];
  book: Book;
  habit: Habit;
  day: string;
  send: Send;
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
  const dates = calendar ?? Array.from({ length: 7 }, (_, index) => shiftDay(day, index - 6));
  const run = book.streaks?.[id] ?? streak(days, goal, today);
  const [editing, edit] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [Icon, color] = Object.hasOwn(visuals, id)
    ? visuals[id as Preset]
    : [CircleCheck, 'bg-muted text-muted-foreground'];
  const progress =
    rating && !total
      ? t.rate
      : check
        ? total
          ? t.done
          : calendar
            ? t.none
            : '—'
        : number.format(total) + ' / ' + number.format(rating ? 5 : goal) + unit;
  const actions = (
    <div
      className={
        calendar
          ? 'flex flex-wrap items-center justify-end gap-1'
          : 'flex flex-wrap items-center gap-1'
      }
    >
      {rating ? (
        [1, 2, 3, 4, 5].map((value) => (
          <Button
            key={value}
            size="sm"
            className={calendar ? 'size-8 px-0' : undefined}
            variant={value === total ? 'default' : 'outline'}
            aria-pressed={value === total}
            disabled={value === total}
            onClick={() => set(value)}
          >
            {value}
          </Button>
        ))
      ) : (
        <Button
          size="sm"
          className="tabular-nums"
          disabled={check && !!total}
          onClick={() => send({ type: 'add', habit: id, day })}
        >
          {check ? t.done : '+' + number.format(step) + unit}
        </Button>
      )}
      {(calendar || days.has(day)) && (
        <Button
          size="sm"
          variant="ghost"
          disabled={!days.has(day)}
          aria-label={t.undo}
          title={t.undo}
          onClick={() => send({ type: 'undo', habit: id, day })}
        >
          {calendar ? <Undo2 aria-hidden="true" /> : t.undo}
        </Button>
      )}
      {calendar && !check && !rating && (
        <Button
          ref={trigger}
          size="sm"
          variant="ghost"
          title={t.edit}
          aria-label={t.edit}
          aria-expanded={editing}
          onClick={() => edit(!editing)}
        >
          <Pencil aria-hidden="true" />
        </Button>
      )}
    </div>
  );
  const correction = (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onKeyDown={(event) => {
        if (calendar && event.key === 'Escape') {
          edit(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const value = Number(new FormData(form).get('total'));
        if (value === total || (await set(value))) {
          form.closest('details')?.removeAttribute('open');
          edit(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }
      }}
    >
      <label>
        {t.total}
        {unit}
        <Input
          key={total}
          type="number"
          name="total"
          min={0}
          max={kind === 'time' ? 1440 : 999999}
          defaultValue={total}
          placeholder="0"
          required
        />
      </label>
      <Button type="submit" size="sm">
        {t.save}
      </Button>
      {calendar && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            edit(false);
            trigger.current?.focus();
          }}
        >
          {t.close}
        </Button>
      )}
    </form>
  );
  if (calendar)
    return (
      <section aria-label={label} className={columns + ' py-3 text-sm'}>
        <div className="flex min-w-0 items-center gap-3">
          <span className={'grid size-10 shrink-0 place-items-center rounded-xl ' + color}>
            <Icon aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2">
              <h2 className="font-semibold text-base wrap-anywhere">{label}</h2>
              {run > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 text-muted-foreground text-xs"
                  title={t.streak}
                >
                  <Flame aria-hidden="true" className="size-3.5 text-dynamic-orange" />
                  <span className="sr-only">{t.streak}</span>
                  {number.format(run)}
                </span>
              )}
            </div>
            <div aria-live="polite" className="text-muted-foreground tabular-nums">
              {progress}
            </div>
          </div>
        </div>
        <div
          className={week + ' col-span-full row-start-2 @3xl:col-auto @3xl:row-auto'}
          role="group"
          aria-label={t.week}
        >
          {dates.map((date) => {
            const value = days.get(date) ?? 0;
            const status = value >= goal ? t.done : value > 0 ? t.partial : t.none;
            const description =
              showDate(date, language) +
              ' · ' +
              status +
              ' · ' +
              number.format(value) +
              unit;
            return (
              <span
                key={date}
                title={description}
                className={
                  date === day
                    ? 'grid size-7 place-items-center rounded-lg bg-muted'
                    : 'grid size-7 place-items-center'
                }
              >
                <span className="sr-only">{description}</span>
                {value >= goal ? (
                  <span className="grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                    <Check aria-hidden="true" className="size-3.5" />
                  </span>
                ) : value > 0 ? (
                  <span className="size-4 rounded-full border border-primary bg-linear-to-r from-primary from-50% to-transparent to-50%" />
                ) : (
                  <span className="size-3 rounded-full border border-muted-foreground/40" />
                )}
              </span>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1 @sm:col-start-2 @sm:row-start-1 @3xl:col-auto @3xl:row-auto">
          {id === 'focus' && day === today && <Timer compact started={book.started} send={send} />}
          {actions}
        </div>
        {editing && <div className="col-span-full justify-self-end">{correction}</div>}
      </section>
    );
  return (
    <section aria-label={label} className="min-w-0 space-y-3 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-base wrap-anywhere">{label}</h2>
        <span className="text-muted-foreground text-xs">
          {t.streak} · {run}
        </span>
      </div>
      <div aria-live="polite" className="font-medium text-xl tabular-nums">
        {progress}
      </div>
      <div className="grid grid-cols-7 gap-1" aria-label={t.week} role="group">
        {dates.map((date) => {
          const value = days.get(date) ?? 0;
          const caption = new Date(date + 'T12:00:00').toLocaleDateString(language, {
            weekday: 'short',
          });
          return (
            <div key={date} className="space-y-1 text-center text-xs" title={date}>
              <div className="text-muted-foreground">{caption}</div>
              <div
                className={
                  value >= goal
                    ? 'rounded-md bg-primary py-1 text-primary-foreground'
                    : 'rounded-md bg-muted py-1'
                }
              >
                <span className="sr-only">{date} </span>
                {value || '–'}
              </div>
            </div>
          );
        })}
      </div>
      {actions}
      {id === 'focus' && day === today && <Timer started={book.started} send={send} />}
      {!check && !rating && (
        <Disclosure>
          <DisclosureTitle className="cursor-pointer text-muted-foreground">
            {t.edit}
          </DisclosureTitle>
          {correction}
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
  const { language } = useI18n();
  const [creating, create] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const dates = Array.from({ length: 7 }, (_, index) => shiftDay(day, index - 6));
  const count =
    book?.habits.filter(({ id, goal }) => (totals(book, id).get(day) ?? 0) >= goal).length ?? 0;
  const xp = book && !book.rewardsOff ? rewards(book) : 0;
  function choose(value: string) {
    if (value >= '1900-01-01' && value <= today) pick(value === today ? '' : value);
  }
  return (
    <Page className="@container mx-auto max-w-6xl space-y-4" steady>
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
          <div className="relative">
            {/* Chromium formats a native date field using the OS locale. */}
            <Button variant="outline" size="sm" onClick={() => picker.current?.showPicker()}>
              <CalendarDays aria-hidden="true" />
              <span className="sr-only">{t.date} </span>
              {showDate(day, language)}
            </Button>
            <Input
              ref={picker}
              className="pointer-events-none absolute inset-0 opacity-0 dark:scheme-dark"
              type="date"
              tabIndex={-1}
              lang={language}
              aria-label={t.date}
              min="1900-01-01"
              max={today}
              value={day}
              onChange={(event) => choose(event.target.value)}
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t.next}
            disabled={day === today}
            onClick={() => choose(shiftDay(day, 1))}
          >
            <ChevronRight />
          </Button>
          <Button variant="outline" size="sm" disabled={day === today} onClick={() => pick('')}>
            {t.today}
          </Button>
        </div>
        <Button
          ref={add}
          disabled={!book || busy}
          aria-expanded={creating}
          onClick={() => create(!creating)}
        >
          <Plus aria-hidden="true" />
          {t.create}
        </Button>
      </header>
      {failed && (
        <div role="alert">
          {t.unavailable} <Button onClick={() => retry()}>{t.retry}</Button>
        </div>
      )}
      {error && <p role="alert">{t.error}</p>}
      {book && (
        <fieldset disabled={busy} aria-busy={busy} className="min-w-0 space-y-4">
          {creating && (
            <Create
              send={send}
              close={() => {
                create(false);
                requestAnimationFrame(() => add.current?.focus());
              }}
            />
          )}
          <div className="flex flex-wrap items-center gap-3 text-sm" role="status">
            <strong className="text-xl tabular-nums">
              {count} / {book.habits.length}
            </strong>
            {t.completed}
            <div
              className={
                book.habits.length > 24 ? 'flex basis-full gap-px' : 'flex min-w-20 flex-1 gap-1'
              }
              aria-hidden="true"
            >
              {book.habits.map(({ id }, i) => (
                <span
                  key={id}
                  className={
                    i < count
                      ? 'h-1.5 flex-1 rounded-full bg-dynamic-green'
                      : 'h-1.5 flex-1 rounded-full bg-muted'
                  }
                />
              ))}
            </div>
          </div>
          <div className="divide-y rounded-2xl border bg-card">
            <div className={columns + ' py-2 text-muted-foreground text-xs font-medium'}>
              <span className="hidden @3xl:block">{t.habit}</span>
              <div className={week + ' col-span-full @3xl:col-auto'}>
                {dates.map((date) => (
                  <span key={date} className={date === day ? 'font-bold text-foreground' : ''}>
                    {new Date(date + 'T12:00:00').toLocaleDateString(language, {
                      weekday: 'short',
                    })}
                  </span>
                ))}
              </div>
              <span className="hidden text-right @3xl:block">{t.log}</span>
            </div>
            {book.habits.map((habit) => (
              <HabitRow
                key={habit.id + day}
                book={book}
                habit={habit}
                day={day}
                send={send}
                calendar={dates}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <Button
              size="sm"
              variant="ghost"
              role="switch"
              aria-checked={!book.rewardsOff}
              onClick={() => send({ type: 'rewards', enabled: !!book.rewardsOff })}
            >
              <Sprout aria-hidden="true" className="text-dynamic-green" />
              {t.garden}
              <span
                className={
                  book.rewardsOff
                    ? 'flex w-7 rounded-full bg-muted-foreground p-0.5'
                    : 'flex w-7 justify-end rounded-full bg-primary p-0.5'
                }
              >
                <span className="size-3 rounded-full bg-background" />
              </span>
            </Button>
            {!book.rewardsOff && <strong>{xp.toLocaleString(language)} XP</strong>}
          </div>
          {!book.rewardsOff &&
            (xp ? (
              <Garden xp={xp} compact />
            ) : (
              <p className="text-muted-foreground text-sm">{t.first}</p>
            ))}
          <p className="text-muted-foreground text-xs">{t.local}</p>
        </fieldset>
      )}
    </Page>
  );
}
