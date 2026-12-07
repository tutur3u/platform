import { ChevronLeft, ChevronRight } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { type DayPlanItem, dayStats, monthCells } from '../../day-plan/model';
import type { Lang, Messages } from '../shared';
import { fill, formatDay, locale } from './format';

/** Monday first: 30 Nov 2026 was a Monday. */
const WEEK = Array.from(
  { length: 7 },
  (_, index) => new Date(Date.UTC(2026, 10, 30 + index))
);

// Today wears the accent; any other day without a plan reads muted.
const NUM =
  'grid size-6.5 place-items-center rounded-full font-bold text-[length:var(--rm-text-sm)] group-data-today:bg-[var(--rm-accent)] group-data-today:text-primary-foreground group-data-quiet:font-semibold group-data-quiet:text-[var(--rm-muted)]';
const DAY =
  'group grid min-h-15.5 content-start justify-items-center gap-0.5 rounded-[var(--rm-radius-sm)] border border-transparent pt-1.5 pb-1 text-[var(--rm-ink)] tabular-nums hover:enabled:bg-[var(--rm-soft)] focus-visible:outline-2 focus-visible:outline-[var(--rm-ring)] focus-visible:outline-offset-2 disabled:cursor-default disabled:opacity-45 aria-pressed:border-[var(--rm-ink)] aria-pressed:bg-[var(--rm-soft)] lg:min-h-16.5';

/** A day's completion as a ring around its date. */
function Ring({ pct, children }: { pct: number | null; children: string }) {
  return (
    <span className="relative grid size-9 place-items-center lg:size-10">
      {pct === null ? null : (
        <svg
          viewBox="0 0 40 40"
          className="absolute inset-0 size-full -rotate-90 fill-none stroke-3"
          aria-hidden
        >
          <circle className="stroke-[var(--rm-line)]" cx="20" cy="20" r="17" />
          {pct > 0 ? (
            <circle
              className="stroke-[var(--rm-live)]"
              cx="20"
              cy="20"
              r="17"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${pct} 100`}
            />
          ) : null}
        </svg>
      )}
      <span className={NUM}>{children}</span>
    </span>
  );
}

/** The month grid: each planned day shows its ring and percentage. */
export function DayPlanCalendar({
  t,
  lang,
  items,
  person,
  month,
  today,
  selected,
  onMonth,
  onSelect,
}: {
  t: Messages['dayPlan'];
  lang: Lang;
  items: readonly DayPlanItem[];
  person: string | null;
  month: string;
  today: string;
  selected: string;
  onMonth: (delta: number | 'today') => void;
  onSelect: (day: string) => void;
}) {
  const title = new Intl.DateTimeFormat(locale(lang), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
  const weekday = new Intl.DateTimeFormat(locale(lang), {
    weekday: 'narrow',
    timeZone: 'UTC',
  });
  return (
    <Card className="grid content-start gap-3 p-4">
      <div className="flex items-center gap-2">
        <h3
          aria-live="polite"
          className="mr-auto font-semibold text-[length:var(--rm-text-lg)] text-[var(--rm-ink)]"
        >
          {title}
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onMonth('today')}
        >
          {t.today}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t.prevMonth}
          onClick={() => onMonth(-1)}
        >
          <ChevronLeft size={16} aria-hidden />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t.nextMonth}
          onClick={() => onMonth(1)}
        >
          <ChevronRight size={16} aria-hidden />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {WEEK.map((day) => (
          <span
            key={day.toISOString()}
            className="pb-1 text-center font-bold text-[length:var(--rm-text-xs)] text-[var(--rm-muted)]"
            aria-hidden
          >
            {weekday.format(day)}
          </span>
        ))}
        {monthCells(month).map(({ date, inMonth }) => {
          const stats = dayStats(items, date, person);
          const label = formatDay(date, lang);
          return (
            <button
              key={date}
              type="button"
              className={DAY}
              disabled={!inMonth}
              aria-pressed={inMonth ? selected === date : undefined}
              aria-current={date === today ? 'date' : undefined}
              aria-label={
                inMonth && stats.total
                  ? fill(stats.total === 1 ? t.dayAriaOne : t.dayAria, {
                      date: label,
                      pct: `${stats.pct}%`,
                      count: stats.total,
                    })
                  : fill(t.dayAriaEmpty, { date: label })
              }
              data-day={date}
              data-today={date === today ? '' : undefined}
              data-planned={stats.total && inMonth ? '' : undefined}
              data-quiet={
                (stats.total && inMonth) || date === today ? undefined : ''
              }
              data-complete={stats.pct === 100 ? '' : undefined}
              onClick={() => onSelect(date)}
            >
              <Ring pct={inMonth ? stats.pct : null}>
                {String(Number(date.slice(8)))}
              </Ring>
              <span
                className="min-h-3.5 font-bold text-[var(--rm-muted)] text-xs/tight group-data-complete:text-[var(--rm-live-text)]"
                aria-hidden
              >
                {inMonth && stats.total ? `${stats.pct}%` : ''}
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
