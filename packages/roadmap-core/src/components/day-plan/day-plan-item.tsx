import { AlarmClock, ArrowUpRight } from '@tuturuuu/icons';
import { Progress } from '@tuturuuu/ui/progress';
import {
  type DayPlanItem,
  type DayPlanStatus,
  isOverdue,
} from '../../day-plan/model';
import type { Status } from '../../live/status';
import { formatDate, type Lang, type Messages, STATUS_ICON } from '../shared';
import { fill } from './format';

/** Each plan status wears the roadmap status it reads as. */
const BADGE: Record<DayPlanStatus, Status> = {
  done: 'live',
  in_progress: 'in_progress',
  review: 'waiting_for_merge',
  planned: 'planned',
};

/** The status label's roadmap tone. */
export const TONE: Record<DayPlanStatus, string> = {
  done: 'bg-[var(--rm-live-fill)] text-[var(--rm-live-text)]',
  in_progress: 'bg-[var(--rm-progress-fill)] text-[var(--rm-progress-text)]',
  review: 'bg-[var(--rm-merge-fill)] text-[var(--rm-merge-text)]',
  planned: 'bg-[var(--rm-planned-fill)] text-[var(--rm-muted)]',
};
const ICON_TONE: Record<DayPlanStatus, string> = {
  done: 'pt-0.5 text-[var(--rm-live-text)]',
  in_progress: 'pt-0.5 text-[var(--rm-progress-text)]',
  review: 'pt-0.5 text-[var(--rm-merge-text)]',
  planned: 'pt-0.5 text-[var(--rm-muted)]',
};
export const BADGE_BASE =
  'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold text-[length:var(--rm-text-xs)] leading-snug';
export const META =
  'm-0 text-[length:var(--rm-text-sm)] text-[var(--rm-muted)] tabular-nums';

/** The promised time beside the owner; overdue once it passes undone. */
function Promised({
  item,
  t,
  lang,
  now,
}: {
  item: DayPlanItem;
  t: Messages['dayPlan'];
  lang: Lang;
  now: number;
}) {
  if (!item.due) return null;
  const overdue = isOverdue(item, now);
  return (
    <span
      className="inline-flex flex-wrap items-center gap-1 text-[var(--rm-ink)] tabular-nums"
      data-overdue={overdue ? '' : undefined}
    >
      <span className="text-[var(--rm-muted)]">{t.promised}</span>
      <time
        dateTime={item.due}
        className={overdue ? 'font-semibold text-destructive' : undefined}
      >
        {formatDate(item.due, lang, true)}
      </time>
      {overdue ? (
        <span className="inline-flex items-center gap-0.5 font-semibold text-destructive">
          <AlarmClock size={13} aria-hidden />
          {t.overdue}
        </span>
      ) : null}
    </span>
  );
}

export function ItemRow({
  item,
  t,
  lang,
  now,
}: {
  item: DayPlanItem;
  t: Messages['dayPlan'];
  lang: Lang;
  now: number;
}) {
  const Icon = STATUS_ICON[BADGE[item.status]];
  const label = t.status[item.status];
  return (
    <li
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-[var(--rm-line)] border-t py-3 first:border-t-0 first:pt-0 lg:grid-cols-[auto_minmax(0,1fr)_220px]"
      data-status={item.status}
    >
      <span className={ICON_TONE[item.status]} aria-hidden>
        <Icon size={16} />
      </span>
      <div className="grid min-w-0 gap-1.5">
        <p
          className={
            item.status === 'done'
              ? 'm-0 wrap-anywhere font-semibold text-[length:var(--rm-text-base)] text-[var(--rm-muted)] leading-snug'
              : 'm-0 wrap-anywhere font-semibold text-[length:var(--rm-text-base)] text-[var(--rm-ink)] leading-snug'
          }
        >
          {item.title}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[length:var(--rm-text-sm)]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rm-ink)]">
            <span
              className="inline-grid size-5 flex-none place-items-center rounded-full bg-[var(--rm-planned-fill)] font-extrabold text-[var(--rm-ink)] text-xs leading-none"
              aria-hidden
            >
              {item.owner?.initials ?? '?'}
            </span>
            {item.owner?.name ?? t.unassigned}
          </span>
          <Promised item={item} t={t} lang={lang} now={now} />
          <a
            className="inline-flex min-h-6 items-center gap-0.5 rounded-md font-[family-name:var(--font-mono-ui)] font-semibold text-[length:var(--rm-text-xs)] text-[var(--rm-muted)] no-underline hover:text-[var(--rm-ink)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--rm-ring)] focus-visible:outline-offset-2"
            href={item.url}
            target="_blank"
            rel="noreferrer"
            aria-label={
              item.key ? fill(t.openTask, { key: item.key }) : t.openTaskNoKey
            }
          >
            {item.key ?? t.openTaskNoKey}
            <ArrowUpRight size={13} aria-hidden />
          </a>
        </div>
      </div>
      <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 lg:col-start-3 lg:row-start-1 lg:self-start lg:justify-end">
        <span className={`${BADGE_BASE} ${TONE[item.status]}`}>
          <Icon size={13} aria-hidden />
          {label}
        </span>
        <span className="flex flex-[1_1_140px] items-center gap-2 lg:basis-full">
          <Progress
            value={item.progress}
            track="muted"
            indicatorTone="success"
            className="h-1.5 flex-1"
            aria-label={fill(t.progress, { pct: `${item.progress}%` })}
          />
          <span
            className={`${META} min-w-[4ch] text-end font-bold`}
            aria-hidden
          >
            {item.progress}%
          </span>
        </span>
      </div>
    </li>
  );
}
