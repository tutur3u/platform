import { useState } from 'react';
import { useI18n } from '../i18n';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** How many names are listed under a chart before "Show all". */
const LISTED = 12;

interface ChartRow { name: string; value: number | null }

export default function InsightChart({ rows, title, kind, select, format }: {
  rows: ChartRow[]; title: string; kind: 'line' | 'bar'; select?: (name: string) => void; format?: (value: number) => string;
}) {
  const { t, language } = useI18n();
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 4 });
  const written = format ?? ((value: number) => number.format(value));
  const [all, setAll] = useState(false);
  const Chart = kind === 'line' ? LineChart : BarChart;
  return (
    <figure className="min-w-0 space-y-3 rounded-xl border bg-card p-3" aria-label={title}>
      <figcaption className="font-semibold text-sm">{title}</figcaption>
      {rows.length === 0 ? <p className="text-muted-foreground text-sm">{t('insights.noEvents')}</p> : <ResponsiveContainer width="100%" height={210} minWidth={0}>
        <Chart data={rows} accessibilityLayer
          onClick={(state) => {
            const label = state?.activeLabel;
            if (typeof label === 'string') select?.(label);
          }} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
          <YAxis width={60} tickFormatter={written} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
          <Tooltip
            formatter={(value) => typeof value === 'number' ? written(value) : value}
            contentStyle={{ background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 'var(--radius)', color: 'var(--popover-foreground)' }}
            itemStyle={{ color: 'var(--popover-foreground)' }} cursor={{ fill: 'var(--accent)', stroke: 'var(--border)' }}
          />
          {kind === 'line'
            ? <Line name={title} dataKey="value" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} dot={rows.length < 16} />
            : <Bar name={title} dataKey="value" fill="var(--chart-4)" radius={[5, 5, 0, 0]} isAnimationActive={false} />}
        </Chart>
      </ResponsiveContainer>}
      {select && rows.length > 0 && <details className="text-xs">
        <summary className="w-fit cursor-pointer rounded text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">{t('insights.pick')}</summary>
        <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label={title}>
          {(all ? rows : rows.slice(-LISTED)).map(({ name }) => <button key={name} type="button" className="max-w-full rounded-full bg-muted px-2 py-1 text-left text-info wrap-anywhere hover:underline"
            onClick={() => select(name)}>{name}</button>)}
          {!all && rows.length > LISTED && <button type="button" className="rounded-full px-2 py-1 font-medium hover:underline" onClick={() => setAll(true)}>{t('insights.pickAll', { n: rows.length })}</button>}
        </div>
      </details>}
    </figure>
  );
}
