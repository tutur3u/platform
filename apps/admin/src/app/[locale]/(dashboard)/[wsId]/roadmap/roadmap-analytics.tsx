import { OpsSection } from '@tuturuuu/ui/custom/ops';
import type {
  RoadmapAnalytics,
  WeekPoint,
} from '@/lib/roadmap-admin/analytics';
import type { ProductionTranslator } from '../production/production-summary';

const WIDTH = 600;
const HEIGHT = 168;
const PAD = { top: 12, right: 8, bottom: 22, left: 28 };
const PLOT_W = WIDTH - PAD.left - PAD.right;
const PLOT_H = HEIGHT - PAD.top - PAD.bottom;

interface Props {
  analytics: RoadmapAnalytics;
  locale: string;
  t: ProductionTranslator;
}

/** Throughput and cycle time for the last weeks, server-rendered SVG. */
export function RoadmapAnalyticsCharts({ analytics, locale, t }: Props) {
  const label = (point: WeekPoint) =>
    new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(point.weekStart));

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <OpsSection
        actions={
          <span className="text-muted-foreground text-xs tabular-nums">
            {t('analytics.shipped_total', {
              count: analytics.shipped,
              weeks: analytics.weeks.length,
            })}
          </span>
        }
        id="roadmap-throughput"
        title={t('analytics.throughput')}
      >
        <BarChart
          label={label}
          points={analytics.weeks}
          t={t}
          title={t('analytics.throughput')}
        />
      </OpsSection>
      <OpsSection
        actions={
          <span className="text-muted-foreground text-xs tabular-nums">
            {analytics.medianCycleDays === null
              ? t('analytics.no_merges')
              : t('analytics.median_overall', {
                  days: analytics.medianCycleDays,
                })}
          </span>
        }
        id="roadmap-cycle-time"
        title={t('analytics.cycle_time')}
      >
        <LineChart
          label={label}
          points={analytics.weeks}
          t={t}
          title={t('analytics.cycle_time')}
        />
      </OpsSection>
    </div>
  );
}

function niceMax(value: number) {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}

function Grid({ max, unit }: { max: number; unit: string }) {
  const ticks = [0, max / 2, max];
  return (
    <g className="text-muted-foreground">
      {ticks.map((tick) => {
        const y = PAD.top + PLOT_H - (tick / max) * PLOT_H;
        return (
          <g key={tick}>
            <line
              className="stroke-border"
              strokeWidth={1}
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y}
              y2={y}
            />
            <text
              className="fill-current text-[10px] tabular-nums"
              dominantBaseline="middle"
              textAnchor="end"
              x={PAD.left - 6}
              y={y}
            >
              {Number.isInteger(tick) ? tick : tick.toFixed(1)}
              {tick === max ? unit : ''}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function XLabels({
  label,
  points,
  x,
}: {
  label: (point: WeekPoint) => string;
  points: WeekPoint[];
  x: (index: number) => number;
}) {
  return (
    <g className="text-muted-foreground">
      {points.map((point, index) =>
        // Every other week, plus the current one, keeps labels apart.
        index % 2 === (points.length - 1) % 2 ? (
          <text
            className="fill-current text-[10px]"
            key={point.weekStart}
            textAnchor="middle"
            x={x(index)}
            y={HEIGHT - 6}
          >
            {label(point)}
          </text>
        ) : null
      )}
    </g>
  );
}

function BarChart({
  label,
  points,
  t,
  title,
}: {
  label: (point: WeekPoint) => string;
  points: WeekPoint[];
  t: ProductionTranslator;
  title: string;
}) {
  const max = niceMax(Math.max(0, ...points.map((point) => point.shipped)));
  const slot = PLOT_W / points.length;
  const barW = Math.max(4, slot - 2 - slot * 0.3);
  const x = (index: number) => PAD.left + slot * index + slot / 2;
  return (
    <figure className="space-y-2">
      <svg
        aria-label={title}
        className="h-auto w-full"
        role="img"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      >
        <Grid max={max} unit="" />
        {points.map((point, index) => {
          const h = (point.shipped / max) * PLOT_H;
          const top = PAD.top + PLOT_H - h;
          const left = x(index) - barW / 2;
          const r = Math.min(4, h, barW / 2);
          return (
            <g key={point.weekStart}>
              <title>
                {t('analytics.bar_tooltip', {
                  week: label(point),
                  count: point.shipped,
                })}
              </title>
              {/* Hit target spans the whole slot, larger than the mark. */}
              <rect
                fill="transparent"
                height={PLOT_H}
                width={slot}
                x={x(index) - slot / 2}
                y={PAD.top}
              />
              {h > 0 ? (
                <path
                  className="fill-primary"
                  d={`M${left},${top + h} V${top + r} Q${left},${top} ${left + r},${top} H${left + barW - r} Q${left + barW},${top} ${left + barW},${top + r} V${top + h} Z`}
                />
              ) : null}
            </g>
          );
        })}
        <XLabels label={label} points={points} x={x} />
      </svg>
      <DataTable label={label} points={points} t={t} value="shipped" />
    </figure>
  );
}

function LineChart({
  label,
  points,
  t,
  title,
}: {
  label: (point: WeekPoint) => string;
  points: WeekPoint[];
  t: ProductionTranslator;
  title: string;
}) {
  const values = points.map((point) => point.medianCycleDays ?? 0);
  const max = niceMax(Math.max(0, ...values));
  const slot = PLOT_W / points.length;
  const x = (index: number) => PAD.left + slot * index + slot / 2;
  const y = (value: number) => PAD.top + PLOT_H - (value / max) * PLOT_H;
  // Weeks without merges break the line instead of reading as zero.
  const segments: string[] = [];
  let current = '';
  points.forEach((point, index) => {
    if (point.medianCycleDays === null) {
      if (current) segments.push(current);
      current = '';
      return;
    }
    current += `${current ? 'L' : 'M'}${x(index)},${y(point.medianCycleDays)} `;
  });
  if (current) segments.push(current);
  return (
    <figure className="space-y-2">
      <svg
        aria-label={title}
        className="h-auto w-full"
        role="img"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      >
        <Grid max={max} unit={t('analytics.days_unit')} />
        {segments.map((d) => (
          <path
            className="stroke-primary"
            d={d}
            fill="none"
            key={d}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
          />
        ))}
        {points.map((point, index) =>
          point.medianCycleDays === null ? null : (
            <g key={point.weekStart}>
              <title>
                {t('analytics.line_tooltip', {
                  week: label(point),
                  days: point.medianCycleDays,
                  count: point.merged,
                })}
              </title>
              <rect
                fill="transparent"
                height={PLOT_H}
                width={slot}
                x={x(index) - slot / 2}
                y={PAD.top}
              />
              <circle
                className="fill-primary stroke-background"
                cx={x(index)}
                cy={y(point.medianCycleDays)}
                r={4}
                strokeWidth={2}
              />
            </g>
          )
        )}
        <XLabels label={label} points={points} x={x} />
      </svg>
      <DataTable label={label} points={points} t={t} value="medianCycleDays" />
    </figure>
  );
}

function DataTable({
  label,
  points,
  t,
  value,
}: {
  label: (point: WeekPoint) => string;
  points: WeekPoint[];
  t: ProductionTranslator;
  value: 'shipped' | 'medianCycleDays';
}) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">
        {t('analytics.show_table')}
      </summary>
      <table className="mt-2 w-full tabular-nums">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 font-medium">{t('analytics.week')}</th>
            <th className="py-1 text-right font-medium">
              {value === 'shipped'
                ? t('analytics.throughput')
                : t('analytics.cycle_time')}
            </th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr className="border-border border-t" key={point.weekStart}>
              <td className="py-1">{label(point)}</td>
              <td className="py-1 text-right">
                {value === 'shipped'
                  ? point.shipped
                  : point.medianCycleDays === null
                    ? '—'
                    : t('analytics.days_value', {
                        days: point.medianCycleDays,
                      })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
