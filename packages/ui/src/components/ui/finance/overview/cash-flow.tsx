'use client';
import { useReportTranslation } from './report-translation';
import { useLocale } from 'next-intl';
import { useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import { Card } from '../../card';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '../../chart';
import { FinanceSegmentedTabs } from '../shared/segmented-tabs';
import { groupFlow, type Interval } from './period';

type Points = Parameters<typeof groupFlow>[0];
export function CashFlow({
  rows,
  money,
  hidden,
}: {
  rows: Points;
  money: (v: number) => string;
  hidden: boolean;
}) {
  const t = useReportTranslation();
  const locale = useLocale();
  const [interval, setInterval] = useState<Interval>(
    rows.length <= 31 ? 'daily' : rows.length <= 91 ? 'weekly' : 'monthly'
  );
  const data = groupFlow(rows, interval);
  const average = data.reduce((sum, b) => sum + b.net, 0) / (data.length || 1);
  const dates = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    month: 'short',
    year:
      rows[0]?.period.slice(0, 4) !== rows.at(-1)?.period.slice(0, 4)
        ? 'numeric'
        : undefined,
    day: interval === 'monthly' ? undefined : 'numeric',
  });
  const dateLabel = (v: string) => dates.format(new Date(v));
  const scale = new Intl.NumberFormat(locale, { notation: 'compact' });
  const config = {
    income: { label: t('income'), color: 'var(--teal)' },
    expense: { label: t('expense'), color: 'var(--orange)' },
    net: { label: t('net'), color: 'var(--purple)' },
  };
  const intervals = ['daily', 'weekly', 'monthly'] as const;
  return (
    <Card className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold text-lg">{t('flow')}</h2>
        <FinanceSegmentedTabs<Interval>
          label={t('flow')}
          value={interval}
          options={intervals.map((value) => ({ value, label: t(value) }))}
          onValueChange={setInterval}
        />
      </div>
      {hidden ? (
        <p className="grid min-h-48 place-items-center rounded-xl bg-muted text-muted-foreground">
          {t('masked')}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground text-xs">
            {Object.entries(config).map(([key, { label }]) => (
              <span className="inline-flex items-center gap-1.5" key={key}>
                <span
                  className={
                    key === 'net'
                      ? 'h-0.5 w-4 bg-dynamic-purple'
                      : key === 'income'
                        ? 'size-2.5 rounded-sm bg-dynamic-teal'
                        : 'size-2.5 rounded-sm bg-dynamic-orange'
                  }
                />
                {label}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 border-current border-t border-dashed" />
              {t('average', { amount: money(average) })}
            </span>
          </div>
          <ChartContainer config={config} className="h-64 w-full">
            <ComposedChart
              data={data}
              accessibilityLayer
              margin={{ top: 8, left: 0, right: 12, bottom: 0 }}
            >
              <CartesianGrid vertical={false} strokeDasharray="4 4" />
              <XAxis
                dataKey="period"
                tickFormatter={dateLabel}
                tickLine={false}
                axisLine={false}
                minTickGap={20}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={54}
                tickFormatter={(value) => scale.format(Number(value))}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(v) => dateLabel(String(v))}
                    formatter={(value, name) => (
                      <span>
                        {String(name)} · {money(Number(value))}
                      </span>
                    )}
                  />
                }
              />
              <ReferenceLine y={0} stroke="var(--muted-foreground)" />
              <ReferenceLine
                y={average}
                stroke="var(--muted-foreground)"
                strokeDasharray="6 5"
              />
              {(['income', 'expense'] as const).map((k) => (
                <Bar
                  key={k}
                  name={config[k].label}
                  dataKey={k}
                  fill={config[k].color}
                  fillOpacity={0.75}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={32}
                  isAnimationActive={false}
                />
              ))}
              <Line
                name={config.net.label}
                dataKey="net"
                dot={data.length < 35}
                stroke={config.net.color}
                strokeWidth={2.5}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ChartContainer>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              {t('table')}
            </summary>
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-right tabular-nums">
                <thead>
                  <tr>
                    {([interval, 'income', 'expense', 'net'] as const).map(
                      (k) => (
                        <th className="p-2" key={k}>
                          {t(k)}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {data.map((b) => (
                    <tr key={b.period}>
                      <th className="p-2" scope="row">
                        {dateLabel(b.period)}
                      </th>
                      <td className="p-2">{money(b.income)}</td>
                      <td className="p-2">{money(b.expense)}</td>
                      <td className="p-2">{money(b.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </Card>
  );
}
