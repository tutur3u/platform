import { CalendarPlus } from '@tuturuuu/icons';
import { Card } from '@tuturuuu/ui/card';
import { Progress } from '@tuturuuu/ui/progress';
import { type DayPlanItem, dayStats, itemsFor } from '../../day-plan/model';
import { EmptyState } from '../empty-state';
import type { Lang, Messages } from '../shared';
import { BADGE_BASE, ItemRow, META, TONE } from './day-plan-item';
import { fill, formatDay } from './format';

const TASKS_HOME = 'https://tuturuuu.com/tasks';

/** The selected day: its percentage, "x of y done" and its own items. */
export function DayPlanDay({
  t,
  lang,
  items,
  person,
  day,
  today,
  now,
}: {
  t: Messages['dayPlan'];
  lang: Lang;
  items: readonly DayPlanItem[];
  person: string | null;
  day: string;
  today: string;
  now: number;
}) {
  const stats = dayStats(items, day, person);
  const own = itemsFor(items, day, person);
  return (
    <Card className="grid content-start gap-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 font-semibold text-[length:var(--rm-text-xl)] text-[var(--rm-ink)] leading-tight">
          {formatDay(day, lang, true)}
        </h3>
        {day === today ? (
          <span className={`${BADGE_BASE} ${TONE.review}`}>{t.today}</span>
        ) : null}
      </div>
      {stats.pct === null ? (
        <EmptyState icon={<CalendarPlus size={18} />} title={t.emptyTitle}>
          <a href={TASKS_HOME} target="_blank" rel="noreferrer">
            {t.emptyAction}
          </a>
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1">
            <span
              className="font-bold text-[length:var(--rm-text-figure)] text-[var(--rm-ink)] leading-none tracking-tight tabular-nums"
              data-testid="dayplan-day-pct"
            >
              {stats.pct}%
            </span>
            <div className="grid min-w-0 gap-1.5">
              <Progress
                value={stats.pct}
                track="muted"
                indicatorTone="success"
                aria-label={`${stats.pct}%`}
              />
              <p className={META}>
                {fill(t.doneOf, { done: stats.done, total: stats.total })}
              </p>
            </div>
          </div>
          <ul className="m-0 grid list-none p-0">
            {own.map((item, index) => (
              <ItemRow
                key={`${index}:${item.url}`}
                item={item}
                t={t}
                lang={lang}
                now={now}
              />
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
