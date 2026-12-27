import { useI18n } from '../i18n';
import { redraws } from '../lib/chart-motion';
import { dateLocale, dayOf, showDate } from '../lib/dates';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** How something grew, one point for each day Lumen noted it. `write` turns a value into words. */
export default function InsightChart({ rows, title, write }: { rows: { day: string; value: number }[]; title: string; write: (value: number) => string }) {
  const { t, language } = useI18n();
  const short = new Intl.DateTimeFormat(dateLocale(language), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <figure ref={redraws} className="min-w-0 space-y-3 rounded-xl border bg-card p-4" aria-label={title}>
      <figcaption className="font-semibold text-sm">{title}</figcaption>
      {rows.length < 2 ? <p className="text-muted-foreground text-sm">{t('insights.oneDay')}</p> : <ResponsiveContainer width="100%" height={180} minWidth={0}>
        <LineChart data={rows} accessibilityLayer margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="day" tickFormatter={(day: string) => short.format(dayOf(day) ?? undefined)} minTickGap={24} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
          <YAxis width={60} tickFormatter={write} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
          <Tooltip
            labelFormatter={(day) => showDate(String(day), language)} formatter={(value) => typeof value === 'number' ? write(value) : value}
            contentStyle={{ background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 'var(--radius)', color: 'var(--popover-foreground)' }}
            itemStyle={{ color: 'var(--popover-foreground)' }} cursor={{ stroke: 'var(--border)' }}
          />
          <Line name={title} dataKey="value" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} dot={rows.length < 16} />
        </LineChart>
      </ResponsiveContainer>}
    </figure>
  );
}
