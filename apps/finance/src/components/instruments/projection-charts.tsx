'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tuturuuu/ui/card';
import { useState } from 'react';
import { formatInstrumentMoney } from './format';
import type { ProjectionResponse } from './types';
import { useInstrumentFormat } from './use-instrument-format';

const LOT_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
];

const LOT_SWATCH_CLASSES = [
  'bg-chart-1',
  'bg-chart-2',
  'bg-chart-3',
  'bg-chart-4',
  'bg-chart-5',
] as const;

const SCENARIO_SWATCH_CLASS: Record<
  'today' | 'minus2' | 'minus4' | 'noReinvest',
  string
> = {
  today: 'bg-foreground',
  minus2: 'bg-chart-2',
  minus4: 'bg-chart-3',
  noReinvest: 'bg-muted-foreground',
};

function compactAxis(value: number): string {
  if (Math.abs(value) >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (Math.abs(value) >= 1e6) return `${(value / 1e6).toFixed(0)}M`;
  return String(Math.round(value));
}

interface StackedReturnChartProps {
  asOf: string;
  lotIds: string[];
  lotName: (lotId: string) => string;
  series: NonNullable<ProjectionResponse['lotReturnSeries']>;
  locale: string;
  currency: string;
  hidden: boolean;
}

export function StackedReturnChart({
  asOf,
  lotIds,
  lotName,
  series,
  locale,
  currency,
  hidden,
}: StackedReturnChartProps) {
  const { day, t } = useInstrumentFormat();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (series.length < 2 || lotIds.length === 0) return null;

  const W = 720;
  const H = 240;
  const pad = { l: 56, r: 16, t: 16, b: 28 };
  const n = series.length;
  const maxVal = Math.max(1, ...series.map((p) => p.total)) * 1.08;
  const xAt = (i: number) => pad.l + (i / (n - 1)) * (W - pad.l - pad.r);
  const yAt = (v: number) => H - pad.b - (v / maxVal) * (H - pad.t - pad.b);

  const todayIdx = Math.max(
    0,
    series.findIndex((p) => p.date >= asOf)
  );

  const cum: number[][] = series.map((pt) => {
    let running = 0;
    return lotIds.map((id) => {
      running += pt.byLot[id] ?? 0;
      return running;
    });
  });

  const buildBandPath = (lotIdx: number, start: number, end: number) => {
    if (end <= start) return '';
    const top: string[] = [];
    const bot: string[] = [];
    for (let i = start; i <= end; i++) {
      top.push(
        `${i === start ? 'M' : 'L'}${xAt(i).toFixed(1)} ${yAt(cum[i]![lotIdx]!).toFixed(1)}`
      );
    }
    for (let i = end; i >= start; i--) {
      const lower = lotIdx > 0 ? cum[i]![lotIdx - 1]! : 0;
      bot.push(`L${xAt(i).toFixed(1)} ${yAt(lower).toFixed(1)}`);
    }
    return `${top.join(' ')} ${bot.join(' ')} Z`;
  };

  const activePoint = hoverIdx !== null ? series[hoverIdx] : null;
  const money = (v: number) =>
    formatInstrumentMoney(v, locale, currency, hidden);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('projection.stacked_title')}</CardTitle>
        <CardDescription>{t('projection.stacked_description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-3 text-muted-foreground text-xs">
          {lotIds.map((id, idx) => {
            const swatch = LOT_SWATCH_CLASSES[idx % LOT_SWATCH_CLASSES.length];
            return (
              <span key={id} className="inline-flex items-center gap-1.5">
                <span
                  className={`inline-block h-2.5 w-2.5 rounded-sm ${swatch}`}
                />
                {lotName(id)}
              </span>
            );
          })}
        </div>

        <div className="relative w-full">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-60 w-full select-none"
            role="img"
            aria-label={t('projection.stacked_title')}
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const x = ((e.clientX - rect.left) / rect.width) * W;
              const idx = Math.max(
                0,
                Math.min(
                  n - 1,
                  Math.round(((x - pad.l) / (W - pad.l - pad.r)) * (n - 1))
                )
              );
              setHoverIdx(idx);
            }}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const v = maxVal * frac;
              const y = yAt(v);
              return (
                <g key={frac}>
                  <line
                    x1={pad.l}
                    x2={W - pad.r}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeWidth={1}
                  />
                  <text
                    x={pad.l - 6}
                    y={y + 4}
                    textAnchor="end"
                    fontSize={11}
                    fill="var(--muted-foreground)"
                  >
                    {hidden ? '•••' : compactAxis(v)}
                  </text>
                </g>
              );
            })}

            {lotIds.map((id, gi) => {
              const fill = LOT_COLORS[gi % LOT_COLORS.length]!;
              return (
                <g key={id}>
                  <path
                    d={buildBandPath(gi, 0, todayIdx)}
                    fill={fill}
                    stroke="var(--background)"
                    strokeWidth={1}
                  />
                  {todayIdx < n - 1 && (
                    <path
                      d={buildBandPath(gi, todayIdx, n - 1)}
                      fill={fill}
                      fillOpacity={0.35}
                      stroke="var(--background)"
                      strokeWidth={1}
                    />
                  )}
                </g>
              );
            })}

            <line
              x1={xAt(todayIdx)}
              x2={xAt(todayIdx)}
              y1={pad.t}
              y2={H - pad.b}
              stroke="var(--foreground)"
              strokeWidth={1.5}
              strokeDasharray="3 3"
            />
            <text
              x={xAt(todayIdx) + 5}
              y={pad.t + 11}
              fontSize={11}
              fontWeight={600}
              fill="var(--foreground)"
            >
              {t('projection.today_marker')}
            </text>

            {hoverIdx !== null && (
              <line
                x1={xAt(hoverIdx)}
                x2={xAt(hoverIdx)}
                y1={pad.t}
                y2={H - pad.b}
                stroke="var(--muted-foreground)"
                strokeWidth={1}
              />
            )}
          </svg>

          {activePoint && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-popover px-3 py-2 text-popover-foreground text-xs">
              <span className="font-medium">
                {day(activePoint.date)}
                {activePoint.isProjected
                  ? ` · ${t('projection.projected_tag')}`
                  : ''}
              </span>
              <span className="font-mono tabular-nums">
                {t('projection.total_label')}: {money(activePoint.total)}
              </span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

interface ReturnVsCouponsChartProps {
  data: NonNullable<ProjectionResponse['returnVsCoupons']>;
  locale: string;
  currency: string;
  hidden: boolean;
}

export function ReturnVsCouponsChart({
  data,
  locale,
  currency,
  hidden,
}: ReturnVsCouponsChartProps) {
  const { day, t } = useInstrumentFormat();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { series, crossoverDate } = data;

  if (series.length < 2) return null;

  const W = 720;
  const H = 200;
  const pad = { l: 56, r: 16, t: 16, b: 28 };
  const n = series.length;
  const maxVal =
    Math.max(
      1,
      ...series.map((p) => Math.max(p.cumulativeReturn, p.cumulativeCoupons))
    ) * 1.1;
  const xAt = (i: number) => pad.l + (i / (n - 1)) * (W - pad.l - pad.r);
  const yAt = (v: number) => H - pad.b - (v / maxVal) * (H - pad.t - pad.b);

  const returnPath = series
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)} ${yAt(p.cumulativeReturn).toFixed(1)}`
    )
    .join(' ');
  const couponPath = series
    .map((p, i) => {
      if (i === 0)
        return `M${xAt(i).toFixed(1)} ${yAt(p.cumulativeCoupons).toFixed(1)}`;
      const prevY = yAt(series[i - 1]!.cumulativeCoupons).toFixed(1);
      return `L${xAt(i).toFixed(1)} ${prevY} L${xAt(i).toFixed(1)} ${yAt(p.cumulativeCoupons).toFixed(1)}`;
    })
    .join(' ');

  const crossIdx = crossoverDate
    ? series.findIndex((p) => p.date === crossoverDate)
    : -1;
  const activePoint = hoverIdx !== null ? series[hoverIdx] : null;
  const money = (v: number) =>
    formatInstrumentMoney(v, locale, currency, hidden);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('projection.rvc_title')}</CardTitle>
        <CardDescription>
          {crossoverDate
            ? t('projection.rvc_crossover', { date: day(crossoverDate) })
            : t('projection.rvc_no_crossover')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-4 text-muted-foreground text-xs">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-foreground" />
            {t('projection.rvc_return_line')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-chart-4" />
            {t('projection.rvc_coupons_line')}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-52 w-full select-none"
          role="img"
          aria-label={t('projection.rvc_title')}
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - rect.left) / rect.width) * W;
            const idx = Math.max(
              0,
              Math.min(
                n - 1,
                Math.round(((x - pad.l) / (W - pad.l - pad.r)) * (n - 1))
              )
            );
            setHoverIdx(idx);
          }}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const v = maxVal * frac;
            const y = yAt(v);
            return (
              <g key={frac}>
                <line
                  x1={pad.l}
                  x2={W - pad.r}
                  y1={y}
                  y2={y}
                  stroke="var(--border)"
                />
                <text
                  x={pad.l - 6}
                  y={y + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="var(--muted-foreground)"
                >
                  {hidden ? '•••' : compactAxis(v)}
                </text>
              </g>
            );
          })}
          <path
            d={couponPath}
            fill="none"
            stroke="var(--chart-4)"
            strokeWidth={2}
          />
          <path
            d={returnPath}
            fill="none"
            stroke="var(--foreground)"
            strokeWidth={2}
          />
          {crossIdx >= 0 && (
            <g>
              <circle
                cx={xAt(crossIdx)}
                cy={yAt(series[crossIdx]!.cumulativeReturn)}
                r={4.5}
                fill="var(--background)"
                stroke="var(--foreground)"
                strokeWidth={2}
              />
              <text
                x={xAt(crossIdx)}
                y={yAt(series[crossIdx]!.cumulativeReturn) - 9}
                textAnchor="middle"
                fontSize={11}
                fontWeight={600}
                fill="var(--foreground)"
              >
                {day(crossoverDate)}
              </text>
            </g>
          )}
          {hoverIdx !== null && (
            <line
              x1={xAt(hoverIdx)}
              x2={xAt(hoverIdx)}
              y1={pad.t}
              y2={H - pad.b}
              stroke="var(--muted-foreground)"
              strokeWidth={1}
            />
          )}
        </svg>

        {activePoint && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-popover px-3 py-2 text-popover-foreground text-xs">
            <span className="font-medium">{day(activePoint.date)}</span>
            <div className="flex gap-4 font-mono tabular-nums">
              <span>
                {t('projection.rvc_return_line')}:{' '}
                {money(activePoint.cumulativeReturn)}
              </span>
              <span>
                {t('projection.rvc_coupons_line')}:{' '}
                {money(activePoint.cumulativeCoupons)}
              </span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface ScenariosChartProps {
  scenarios: NonNullable<ProjectionResponse['scenarios']>;
  showReal: boolean;
  reinvestEnabled: boolean;
  locale: string;
  currency: string;
  hidden: boolean;
}

export function ScenariosChart({
  scenarios,
  showReal,
  reinvestEnabled,
  locale,
  currency,
  hidden,
}: ScenariosChartProps) {
  const { day, t } = useInstrumentFormat();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const lines = reinvestEnabled
    ? ([
        ['today', t('projection.scenario_today'), 'var(--foreground)', false],
        ['minus2', t('projection.scenario_m2'), 'var(--chart-2)', false],
        ['minus4', t('projection.scenario_m4'), 'var(--chart-3)', false],
        [
          'noReinvest',
          t('projection.scenario_none'),
          'var(--muted-foreground)',
          true,
        ],
      ] as const)
    : ([
        [
          'noReinvest',
          t('projection.scenario_none'),
          'var(--muted-foreground)',
          true,
        ],
      ] as const);

  const primary = scenarios.today.weeklySeries;
  if (primary.length < 2) return null;

  const W = 720;
  const H = 260;
  const pad = { l: 56, r: 56, t: 16, b: 28 };
  const n = primary.length;
  const pick = (pt: { nominal: number; real: number }) =>
    showReal ? pt.real : pt.nominal;

  const maxVal =
    Math.max(
      1,
      ...lines.flatMap(([k]) => scenarios[k].weeklySeries.map(pick))
    ) * 1.06;
  const xAt = (i: number) => pad.l + (i / (n - 1)) * (W - pad.l - pad.r);
  const yAt = (v: number) => H - pad.b - (v / maxVal) * (H - pad.t - pad.b);
  const money = (v: number) =>
    formatInstrumentMoney(v, locale, currency, hidden);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4 text-muted-foreground text-xs">
        {lines.map(([k, label]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span
              className={`inline-block h-0.5 w-4 ${SCENARIO_SWATCH_CLASS[k]}`}
            />
            {label}
          </span>
        ))}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-64 w-full select-none"
        role="img"
        aria-label={t('projection.scenarios_title')}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - rect.left) / rect.width) * W;
          const idx = Math.max(
            0,
            Math.min(
              n - 1,
              Math.round(((x - pad.l) / (W - pad.l - pad.r)) * (n - 1))
            )
          );
          setHoverIdx(idx);
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const v = maxVal * frac;
          const y = yAt(v);
          return (
            <g key={frac}>
              <line
                x1={pad.l}
                x2={W - pad.r}
                y1={y}
                y2={y}
                stroke="var(--border)"
              />
              <text
                x={pad.l - 6}
                y={y + 4}
                textAnchor="end"
                fontSize={11}
                fill="var(--muted-foreground)"
              >
                {hidden ? '•••' : compactAxis(v)}
              </text>
            </g>
          );
        })}

        {lines.map(([k, , color, dashed]) => {
          const pts = scenarios[k].weeklySeries;
          const path = pts
            .map(
              (pt, i) =>
                `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)} ${yAt(pick(pt)).toFixed(1)}`
            )
            .join(' ');
          const lastVal = pick(pts[pts.length - 1]!);
          return (
            <g key={k}>
              <path
                d={path}
                fill="none"
                stroke={color}
                strokeWidth={2}
                strokeDasharray={dashed ? '4 3' : undefined}
              />
              <text
                x={xAt(n - 1) + 5}
                y={yAt(lastVal) + 4}
                fontSize={11}
                fill="var(--foreground)"
              >
                {hidden ? '•••' : compactAxis(lastVal)}
              </text>
            </g>
          );
        })}

        {hoverIdx !== null && (
          <line
            x1={xAt(hoverIdx)}
            x2={xAt(hoverIdx)}
            y1={pad.t}
            y2={H - pad.b}
            stroke="var(--muted-foreground)"
            strokeWidth={1}
          />
        )}
      </svg>

      {hoverIdx !== null && (
        <div className="rounded-md border bg-popover p-3 text-popover-foreground text-xs">
          <div className="mb-1 font-medium">{day(primary[hoverIdx]?.date)}</div>
          <div className="grid gap-1 sm:grid-cols-2">
            {lines.map(([k, label]) => {
              const pt = scenarios[k].weeklySeries[hoverIdx];
              return (
                <div key={k} className="flex justify-between gap-2">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="font-mono tabular-nums">
                    {pt ? money(pick(pt)) : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
