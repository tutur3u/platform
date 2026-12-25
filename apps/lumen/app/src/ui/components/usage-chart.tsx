import { type KeyboardEvent, useState } from 'react';
import { useI18n } from '../i18n';
import { axisTop, type Column } from '../lib/usage-columns';
import { spentText } from '../model-catalog-api';
import './usage-chart.css';

export type Metric = 'cost' | 'requests' | 'tokens';

/**
 * What was used over the chosen days, as columns. Each one is a button that opens its requests. Tab stops here once, and
 * the arrow keys go from one to the next. `axis` writes a round figure, `write` an exact one.
 */
export function UsageChart({ columns, metric, title, axis, write, select }: {
  columns: Column[]; metric: Metric; title: string; axis: (value: number) => string; write: (value: number) => string; select: (column: Column) => void;
}) {
  const { t, language } = useI18n();
  const [at, setAt] = useState<string>();
  const top = axisTop(Math.max(0, ...columns.map((column) => column[metric] ?? 0)), metric !== 'cost');
  const count = new Intl.NumberFormat(language);
  const used = columns.filter((column) => column.requests > 0);
  const stop = columns.find((column) => column.name === at && !column.later)?.name ?? used.at(-1)?.name ?? columns.findLast((column) => !column.later)?.name;
  // About eight names fit, four on a phone. The newest always has one.
  const every = Math.max(1, Math.ceil(columns.length / 8));
  const named = (index: number) => (columns.length - 1 - index) % every === 0 && (index === 0 || index >= every / 2);
  const said = ({ [metric]: value, low }: Column) => value === null ? t(metric === 'cost' ? 'usage.unknownCost' : 'insights.tokensUnknown') : spentText(t, write(value), { atLeast: Number(metric === 'cost' && low) });
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button')];
    const now = buttons.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowRight' ? now + 1 : event.key === 'ArrowLeft' ? now - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : undefined;
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
  };
  return (
    <figure aria-label={title} className="space-y-2">
      <div className="usage-plot">
        <div aria-hidden="true" className="usage-scale">{[top, top / 2, 0].map((value) => <span key={value}><span>{axis(value)}</span></span>)}</div>
        <div role="group" aria-label={title} className="usage-columns" onKeyDown={move}>
          {columns.map((column, index) => {
            if (column.later) return <span key={column.name} className="usage-column" />;
            const value = column[metric];
            const requests = t(column.requests === 1 ? 'insights.oneRequest' : 'insights.nRequests', { n: count.format(column.requests) });
            const share = value ? Math.max(1.5, 100 * value / top) : 0;
            return (
              <button key={column.name} type="button" className="usage-column" data-side={index < columns.length / 2 ? 'start' : 'end'} tabIndex={column.name === stop ? 0 : -1}
                aria-label={`${column.label}: ${said(column)}${metric === 'requests' ? '' : `, ${requests}`}`} onFocus={() => setAt(column.name)} onClick={() => select(column)}>
                {share > 0 && <svg aria-hidden="true"><rect y={`${100 - share}%`} width="100%" height="110%" rx="4" /></svg>}
                <span aria-hidden="true" className="usage-tip"><strong className="block text-sm tabular-nums">{metric === 'requests' ? requests : said(column)}</strong>
                  {metric !== 'requests' && <span className="block text-muted-foreground tabular-nums">{requests}</span>}<span className="block text-muted-foreground">{column.label}</span></span>
              </button>
            );
          })}
          {!used.length && <p className="absolute inset-0 grid place-items-center text-muted-foreground text-sm">{t('insights.noEvents')}</p>}
        </div>
        <div aria-hidden="true" className="usage-days">{columns.map((column, index) =>
          <span key={column.name} data-minor={(columns.length - 1 - index) / every % 2 === 1 ? '' : undefined}>{named(index) && column.short}</span>)}</div>
      </div>
      {used.length > 0 && <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded text-muted-foreground text-xs">{t('insights.pick')}</summary>
        <ul className="mt-1 max-h-72 overflow-y-auto">{used.toReversed().map((column) => <li key={column.name}>
          <button type="button" className="flex min-h-8 w-full items-center justify-between gap-4 rounded px-2 text-left hover:bg-accent/50" onClick={() => select(column)}>
            <span>{column.label}</span><span className="text-right tabular-nums">{said(column)}</span>
          </button>
        </li>)}</ul>
      </details>}
    </figure>
  );
}
