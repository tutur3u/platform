import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useLayoutEffect, useRef, useState } from 'react';
import type { BenchmarkEntry } from '../../../benchmark/published';
import { useI18n } from '../../i18n';
import { layoutChart, type Metric } from './chart-layout';
import { useFigures } from './facts';

const HEIGHT = 340;

/** A model's place on the lower axis. `null` for one that costs nothing, undefined when it was not measured. */
export function valueOf({ result }: BenchmarkEntry, metric: Metric): number | null | undefined {
  if (metric === 'speed') return result.tokensPerSecond ?? undefined;
  return result.model.open ? null : result.cost ? result.cost.usd / (result.cases * result.runs) * 100 : undefined;
}

/** Right answers against cost or speed. Each dot has a line for its range; the table below says the same in words. */
export function Chart({ entries, metric, active, open, onActive, onOpen }: {
  /** Highest score first. */
  entries: readonly BenchmarkEntry[]; metric: Metric; active: string | null; /** Whose details are open. */ open: readonly string[]; onActive: (id: string | null) => void; onOpen: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const figures = useFigures();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useLayoutEffect(() => {
    const own = box.current;
    if (!own) return;
    const measure = () => setWidth(Math.max(280, own.clientWidth));
    const sizes = new ResizeObserver(measure);
    sizes.observe(own);
    measure();
    return () => sizes.disconnect();
  }, []);
  const measured = entries.flatMap((entry) => { const value = valueOf(entry, metric); return value === undefined ? [] : [{ entry, value }]; });
  const missing = entries.filter((entry) => valueOf(entry, metric) === undefined);
  const both = new Set(entries.map(({ result }) => result.model.open)).size > 1;
  const tick = (value: number) => metric === 'cost' ? figures.about(value) : figures.number(value, 1);
  const { left, right, top, bottom, start, lane, rows, columns, points, y } = layoutChart(
    measured.map(({ entry: { result, range }, value }) => ({ id: result.id, name: result.model.name, value, ...range })), { metric, width, height: HEIGHT, text: { tick, free: t('bench.costNone') } });
  const best = entries[0]!.range, axis = t(metric === 'cost' ? 'bench.cost' : 'bench.axis.speed');
  return (
    <figure className="space-y-2">
      <div ref={box} className="w-full min-w-0">
        {measured.length > 0 && <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="group" aria-label={t('bench.chart', { axis })} className="block max-w-full select-none overflow-visible text-xs tabular-nums">
          <rect x={left} y={y(best.high)} width={right - left} height={y(best.low) - y(best.high)} fill="var(--chart-1)" opacity="0.07" />
          <line x1={left} x2={right} y1={y(best.low)} y2={y(best.low)} stroke="var(--chart-1)" strokeDasharray="2 3" />
          <g aria-hidden="true" fill="var(--muted-foreground)">
            <text x={0} y={11}>{t('bench.score')}</text>
            {rows.map((row) => <g key={row.value}>
              <line x1={left} x2={right} y1={row.y} y2={row.y} stroke="var(--border)" />
              <text x={left - 8} y={row.y} dy="0.35em" textAnchor="end">{figures.percent(row.value)}</text>
            </g>)}
            {columns.map((column) => <text key={column.value} x={column.x} y={bottom + 17} textAnchor="middle">{tick(column.value)}</text>)}
            {lane && <text x={(lane.left + lane.right) / 2} y={bottom + 17} textAnchor="middle">{t('bench.costNone')}</text>}
            {lane && lane.right < right && <line x1={lane.right + 7} x2={lane.right + 7} y1={top} y2={bottom} stroke="var(--border)" strokeDasharray="3 3" />}
            {columns.length > 0 && <text x={(start + right) / 2} y={bottom + 36} textAnchor="middle">{axis}</text>}
          </g>
          {points.map((point, index) => {
            const { result } = measured[index]!.entry, dim = active !== null && active !== point.id, local = result.model.open, marked = active === point.id || open.includes(point.id);
            const value = metric === 'cost' ? figures.cost(result) : figures.speed(result);
            const score = t('bench.scoreShort', { right: figures.number(result.right), total: figures.number(result.cases * result.runs), score: figures.percent(point.share), low: figures.percent(point.low), high: figures.percent(point.high) });
            return <Tooltip key={point.id}>
              <TooltipTrigger asChild>
                <g role="button" tabIndex={0} aria-label={`${point.name}: ${score} ${t(`bench.metric.${metric}`)}: ${value}`} opacity={dim ? 0.3 : 1} className="group cursor-pointer outline-none"
                  onPointerEnter={() => onActive(point.id)} onPointerLeave={() => onActive(null)} onFocus={() => onActive(point.id)} onBlur={() => onActive(null)}
                  onClick={() => onOpen(point.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(point.id); } }}>
                  <polygon points={point.area} fill="transparent" />
                  {/* Only the area and the name take a press: a dot or its ring would cover a dot right beside it. */}
                  <g pointerEvents="none">
                    <line x1={point.x} x2={point.x} y1={point.top} y2={point.bottom} stroke="var(--chart-1)" strokeWidth={marked ? 3 : 1.5} strokeLinecap="round" />
                    {open.includes(point.id) && <circle cx={point.x} cy={point.y} r={10} fill="none" stroke="var(--chart-1)" strokeWidth={1.5} />}
                    <circle cx={point.x} cy={point.y} r={6} className="group-focus-visible:fill-foreground group-focus-visible:stroke-foreground" fill={local ? 'var(--card)' : 'var(--chart-1)'} stroke={local ? 'var(--chart-1)' : 'var(--card)'} strokeWidth={2} />
                  </g>
                  {point.label && <text x={point.label.x} y={point.label.y} dy="0.35em" textAnchor={point.label.end ? 'end' : 'start'} fill="var(--foreground)" stroke="var(--card)" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">{point.name}</text>}
                </g>
              </TooltipTrigger>
              <TooltipContent className="max-w-64"><strong className="block font-medium">{point.name}</strong>{score}<span className="block">{t(`bench.metric.${metric}`)}: {value}</span></TooltipContent>
            </Tooltip>;
          })}
        </svg>}
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
        {both && <><Mark label={t('bench.kind.online')} /><Mark label={t('bench.kind.local')} local /></>}
        <span>{t('bench.chartHint')}</span>
        {metric === 'cost' && columns.length > 1 && <span>{t('bench.chart.steps')}</span>}
        {metric === 'speed' && measured.length > 0 && <span>{t(entries.some(({ result }) => result.model.open) ? 'bench.speedNote' : 'bench.speedNoteClosed')}</span>}
        {points.some(({ label }) => !label) && <span>{t('bench.chart.names')}</span>}
        {missing.length > 0 && <span>{t('bench.missing', { names: new Intl.ListFormat(language).format(missing.map(({ result }) => result.model.name)) })}</span>}
      </figcaption>
    </figure>
  );
}

const Mark = ({ label, local = false }: { label: string; local?: boolean }) => <span className="flex items-center gap-1.5">
  <svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill={local ? 'var(--card)' : 'var(--chart-1)'} stroke="var(--chart-1)" strokeWidth="2" /></svg>{label}
</span>;
