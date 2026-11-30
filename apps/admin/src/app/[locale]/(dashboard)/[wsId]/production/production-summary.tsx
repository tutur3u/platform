import {
  CalendarClock,
  CheckCircle2,
  Database,
  GitBranch,
  ShieldCheck,
} from '@tuturuuu/icons';
import { StatePanel, StatTile } from '@tuturuuu/ui/custom/ops';
import Link from 'next/link';
import type { ProductionStatusSnapshot } from '@/lib/production-status/aggregate';
import { ageSince, formatAge, formatUtcTime } from '@/lib/fleet/format';
import {
  commitUrl,
  daysTone,
  migrationTone,
  shortSha,
  verdictTone,
} from '@/lib/production-status/view';

export type ProductionTranslator = (
  key: string,
  values?: Record<string, string | number>
) => string;

interface Props {
  locale: string;
  t: ProductionTranslator;
  snapshot: ProductionStatusSnapshot;
  /** Links the headline to the full board (used on the overview). */
  boardHref?: string;
}

export function ProductionSummary({ boardHref, locale, snapshot, t }: Props) {
  const now = new Date(snapshot.generatedAt);
  const { pin, pinRuns, summary } = snapshot;
  const pinAge = formatAge(ageSince(pin?.at, now), locale);
  const pending = snapshot.pendingMigrations;

  const headline = summary.allOnPin ? (
    <StatePanel
      action={
        boardHref ? (
          <Link
            className="text-sm underline-offset-4 hover:underline"
            href={boardHref}
          >
            {t('open_board')}
          </Link>
        ) : undefined
      }
      icon={<CheckCircle2 />}
      title={
        summary.allOnPinAt
          ? t('headline.all_on_pin_at', {
              time: formatUtcTime(summary.allOnPinAt, locale),
            })
          : t('headline.all_on_pin')
      }
      tone="positive"
    />
  ) : (
    <StatePanel
      action={
        boardHref ? (
          <Link
            className="text-sm underline-offset-4 hover:underline"
            href={boardHref}
          >
            {t('open_board')}
          </Link>
        ) : undefined
      }
      detail={
        summary.behind > 0 && summary.maxDaysBehind !== null
          ? t('headline.behind_detail', {
              count: summary.behind,
              days: summary.maxDaysBehind,
            })
          : undefined
      }
      icon={<CalendarClock />}
      title={t('headline.not_all_on_pin', {
        known: summary.platformKnown,
        onPin: summary.onPin,
      })}
      tone={
        daysTone(summary.maxDaysBehind) === 'critical' ? 'critical' : 'warning'
      }
    />
  );

  return (
    <div className="space-y-3">
      {headline}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile
          detail={t('tiles.days_behind_detail', { count: summary.behind })}
          icon={<CalendarClock />}
          label={t('tiles.days_behind')}
          tone={daysTone(summary.maxDaysBehind)}
          unknownLabel={
            summary.behind === 0 ? t('tiles.none_behind') : t('unknown')
          }
          value={
            summary.maxDaysBehind === null
              ? null
              : t('days', { count: summary.maxDaysBehind })
          }
        />
        <StatTile
          detail={t('tiles.on_pin_detail', { total: summary.platformTotal })}
          icon={<CheckCircle2 />}
          label={t('tiles.on_pin')}
          tone={summary.allOnPin ? 'positive' : 'warning'}
          unknownLabel={t('unknown')}
          value={
            summary.platformKnown === 0
              ? null
              : `${summary.onPin}/${summary.platformKnown}`
          }
        />
        <StatTile
          detail={
            pin
              ? t('tiles.pin_detail', {
                  sha: shortSha(pin.sha),
                  age: pinAge ?? t('unknown'),
                })
              : undefined
          }
          icon={<GitBranch />}
          label={t('tiles.main_ahead')}
          tone={snapshot.mainAheadOfPin ? 'warning' : 'positive'}
          unknownLabel={t('unknown')}
          value={
            snapshot.mainAheadOfPin === null
              ? null
              : t('commits', { count: snapshot.mainAheadOfPin })
          }
        />
        <StatTile
          detail={
            pinRuns
              ? t('tiles.ci_detail', {
                  passed: pinRuns.succeeded,
                  total: pinRuns.total,
                })
              : undefined
          }
          icon={<ShieldCheck />}
          label={t('tiles.pin_ci')}
          tone={verdictTone(pinRuns?.verdict ?? null)}
          unknownLabel={t('unknown')}
          value={
            pinRuns && pinRuns.verdict !== 'unknown'
              ? t(`verdict.${pinRuns.verdict}`)
              : null
          }
        />
        <StatTile
          className="col-span-2 lg:col-span-1"
          detail={t(`migration_run.${pinRuns?.migrations ?? 'unknown'}`)}
          icon={<Database />}
          label={t('tiles.migrations')}
          tone={
            pending && pending.length > 0
              ? 'warning'
              : migrationTone(pinRuns?.migrations ?? null)
          }
          unknownLabel={t('unknown')}
          value={
            pending === null
              ? null
              : snapshot.pendingMigrationsTruncated
                ? t('tiles.migrations_pending_many', { count: pending.length })
                : t('tiles.migrations_pending', { count: pending.length })
          }
        />
      </div>
      {!boardHref && pin && pinRuns && pinRuns.failedNames.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          {t('failing_on_pin')}{' '}
          <a
            className="text-foreground underline-offset-4 hover:underline"
            href={commitUrl(pin.sha)}
            rel="noreferrer"
            target="_blank"
          >
            {pinRuns.failedNames.join(', ')}
          </a>
        </p>
      ) : null}
      {!boardHref && pending && pending.length > 0 ? (
        <p className="break-all text-muted-foreground text-sm">
          {t('pending_migrations')}{' '}
          <span className="font-mono text-foreground text-xs">
            {pending.join(', ')}
          </span>
        </p>
      ) : null}
    </div>
  );
}
