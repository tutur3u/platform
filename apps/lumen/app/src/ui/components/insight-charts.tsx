import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

interface ChartRow { name: string; value: number | null }

export default function InsightChart({ rows, title, kind, select, format }: {
  rows: ChartRow[]; title: string; kind: 'line' | 'bar'; select?: (name: string) => void; format?: (value: number) => string;
}) {
  const Chart = kind === 'line' ? LineChart : BarChart;
  return (
    <figure className="min-w-0 space-y-3 rounded-xl border bg-card p-3" aria-label={title}>
      <figcaption className="font-semibold text-sm">{title}</figcaption>
      <ResponsiveContainer width="100%" height={210} minWidth={0}>
        <Chart data={rows} accessibilityLayer
          onClick={(state) => {
            const label = state?.activeLabel;
            if (typeof label === 'string') select?.(label);
          }} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
          <YAxis width={60} tickFormatter={format} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
          <Tooltip
            formatter={(value) => typeof value === 'number' && format ? format(value) : value}
            contentStyle={{ background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 'var(--radius)', color: 'var(--popover-foreground)' }}
            itemStyle={{ color: 'var(--popover-foreground)' }} cursor={{ fill: 'var(--accent)', stroke: 'var(--border)' }}
          />
          {kind === 'line'
            ? <Line name={title} dataKey="value" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} dot={rows.length < 16} />
            : <Bar name={title} dataKey="value" fill="var(--chart-4)" radius={[5, 5, 0, 0]} isAnimationActive={false} />}
        </Chart>
      </ResponsiveContainer>
      {select && rows.length > 0 && <div className="flex max-h-24 flex-wrap gap-1 overflow-auto" aria-label={title}>
        {rows.map(({ name }) => <button key={name} type="button" className="rounded-full bg-muted px-2 py-1 text-xs text-info hover:underline"
          onClick={() => select(name)}>{name}</button>)}
      </div>}
    </figure>
  );
}
