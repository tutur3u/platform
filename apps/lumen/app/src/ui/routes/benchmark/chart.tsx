import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useLayoutEffect, useRef, useState } from 'react';
import type { BenchmarkEntry } from '../../../benchmark/published';
import { MakerShape, makerOf } from '../../components/maker-mark';
import { useI18n } from '../../i18n';
import { redraws } from '../../lib/chart-motion';
import { type ChartPoint, layoutChart, LINE, MARK, type Metric, PLACE } from './chart-layout';
import { useFigures } from './facts';

const HEIGHT = 340;
const nameOf = ({ name, note }: Pick<ChartPoint, 'name' | 'note'>) => note ? `${name}, ${note}` : name;

/** A model's place on the lower axis. `null` for one that costs nothing, undefined when it was not measured. */
export function valueOf({ result }: BenchmarkEntry, metric: Metric): number | null | undefined {
  if (metric === 'speed') return result.tokensPerSecond ?? undefined;
  if (metric === 'memory') return result.model.open && result.memory.peakBytes ? result.memory.peakBytes / 1e9 : undefined;
  return result.model.open ? null : result.cost ? result.cost.usd / (result.cases * result.runs) * 100 : undefined;
}

/** Right answers against speed, cost or memory. Each mark is its maker's logo with a line for its range; the table above says the same in words. */
export function Chart({ entries, metric, active, open, onActive, onOpen }: {
  entries: readonly BenchmarkEntry[]; metric: Metric; active: string | null; /** Whose details are open. */ open: readonly string[]; onActive: (id: string | null) => void; /** The one pressed, then those its mark touches. */ onOpen: (ids: readonly string[]) => void;
}) {
  const { t, language } = useI18n();
  const figures = useFigures();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useLayoutEffect(() => {
    const own = box.current;
    if (!own) return;
    const measure = () => setWidth(Math.max(200, own.clientWidth));
    const sizes = new ResizeObserver(measure);
    sizes.observe(own);
    measure();
    return () => sizes.disconnect();
  }, []);
  const measured = entries.flatMap((entry) => { const value = valueOf(entry, metric); return value === undefined ? [] : [{ entry, value }]; });
  const both = new Set(entries.map(({ result }) => result.model.open)).size > 1;
  // Those that reasoned are not ranked against the others, so the chart says which they are.
  const mixed = new Set(entries.map(({ result }) => result.settings.reasoning !== 'off')).size > 1;
  const tick = (value: number) => metric === 'cost' ? figures.about(value) : figures.number(value, 1);
  const { left, right, top, bottom, start, lane, rows, columns, points } = layoutChart(
    measured.map(({ entry: { result, range }, value }) => ({ id: result.id, name: result.model.name, note: mixed && result.settings.reasoning !== 'off' ? t('bench.chart.reasoned') : undefined, value, ...range })), { metric, width, height: HEIGHT, text: { tick, free: t('bench.costNone') } });
  const prices = metric === 'cost' ? measured.flatMap(({ value }) => value === null ? [] : [value]) : [], ends = prices.length ? [tick(Math.min(...prices)), tick(Math.max(...prices))] : [];
  // Prices this close leave room for one amount on the scale, which says nothing about the distance between them.
  const narrow = columns.length < 2 && ends[0] !== ends[1];
  const axis = t(metric === 'cost' ? 'bench.cost' : `bench.axis.${metric}`);
  return (
    <figure ref={redraws} className="space-y-2">
      {/* The room at the end is for the round button over the page, which would cover the end of the scale. */}
      <div className="pr-9"><div ref={box} className="w-full min-w-0">
        {measured.length > 0 && <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="group" aria-label={t('bench.chart', { axis })} className="block max-w-full select-none overflow-visible text-xs tabular-nums">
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
          {/* All ranges first, so that none runs over a logo. */}
          <g aria-hidden="true" pointerEvents="none">
            {points.map(({ id, x, y, mark, top: high, bottom: low }, index) => <g key={id} data-at={`${x} ${y}`} data-maker={makerOf(measured[index]!.entry.result.model.maker).key} stroke="var(--maker)" strokeLinecap="round" opacity={active !== null && active !== id ? 0.3 : 1}>
              <line x1={x} x2={x} y1={high} y2={low} strokeWidth={active === id || open.includes(id) ? 3 : 1.5} />
              {(mark.x !== x || mark.y !== y) && <><line x1={x} x2={mark.x} y1={y} y2={mark.y} strokeWidth={1} /><circle cx={x} cy={y} r={PLACE} fill="var(--maker)" stroke="var(--card)" strokeWidth={1} /></>}
            </g>)}
          </g>
          {points.map((point, index) => {
            const { result } = measured[index]!.entry, dim = active !== null && active !== point.id, { mark } = point;
            const value = figures[metric](result), name = nameOf(point), press = () => onOpen([point.id, ...point.touching]);
            const near = points.filter(({ id }) => point.touching.includes(id)).map(nameOf), here = near.length ? t('bench.chart.here', { names: new Intl.ListFormat(language).format(near) }) : '';
            const score = t('bench.scoreShort', { right: figures.number(result.right), total: figures.number(result.cases * result.runs), score: figures.percent(point.share), low: figures.percent(point.low), high: figures.percent(point.high) });
            return <Tooltip key={point.id}>
              <TooltipTrigger asChild>
                <g role="button" data-at={`${mark.x} ${mark.y}`} data-maker={makerOf(result.model.maker).key} tabIndex={0} aria-label={`${name}: ${score} ${t(`bench.metric.${metric}`)}: ${value}${here && `. ${here}`}`} opacity={dim ? 0.3 : 1} className="group cursor-pointer outline-none"
                  onPointerEnter={() => onActive(point.id)} onPointerLeave={() => onActive(null)} onFocus={() => onActive(point.id)} onBlur={() => onActive(null)}
                  onClick={press} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); press(); } }}>
                  <polygon points={point.area} fill="transparent" />
                  {/* Only the area and the name take a press: a mark or its ring would cover one right beside it. */}
                  <g pointerEvents="none">
                    <circle cx={mark.x} cy={mark.y} r={MARK + 1} fill="var(--card)" />
                    <circle cx={mark.x} cy={mark.y} r={MARK + 2} fill="none" stroke="var(--foreground)" strokeWidth={2} className={open.includes(point.id) ? undefined : 'invisible group-focus-visible:visible'} />
                    <MakerShape maker={result.model.maker} online={!result.model.open} x={mark.x} y={mark.y} r={MARK} />
                  </g>
                  {point.label && <text y={point.label.y - (point.label.lines.length - 1) * LINE / 2} dy="0.35em" textAnchor={point.label.end ? 'end' : 'start'} fill="var(--foreground)" stroke="var(--card)" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">{point.label.lines.map((line, at) => <tspan key={line} x={point.label!.x} dy={at ? LINE : undefined}>{line}</tspan>)}</text>}
                </g>
              </TooltipTrigger>
              <TooltipContent className="max-w-64"><strong className="block font-medium">{name}</strong>{score}<span className="block">{t(`bench.metric.${metric}`)}: {value}</span>{here && <span className="block">{here}</span>}</TooltipContent>
            </Tooltip>;
          })}
        </svg>}
      </div></div>
      {(both || narrow) && <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
        {both && <><Mark label={t('bench.kind.online')} /><Mark label={t('bench.kind.local')} local /></>}
        {narrow && <span>{t('bench.chart.from', { low: ends[0]!, high: ends[1]! })}</span>}
      </figcaption>}
    </figure>
  );
}

/** The two shapes, without a maker. */
const Mark = ({ label, local = false }: { label: string; local?: boolean }) => <span className="flex items-center gap-1.5">
  <svg width="12" height="12" aria-hidden="true" fill="var(--muted-foreground)">{local ? <rect width="12" height="12" rx="3" /> : <circle cx="6" cy="6" r="6" />}</svg>{label}
</span>;
