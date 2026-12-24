import { useRef, useState } from 'react';
import type { BenchmarkFile } from '../../../benchmark/format';
import type { BenchmarkList } from '../../../benchmark/published';
import type { Machine } from '../../../local-ai/machine';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { Chart, valueOf } from './chart';
import type { Metric } from './chart-layout';
import { ResultsTable } from './results-table';

const METRICS = ['speed', 'cost', 'memory'] as const satisfies readonly Metric[];

/** The ranking and the chart under it. They point at each other: a model marked in one is marked in both. */
export function Comparison({ file, lists, machine, onSetUp }: {
  file: BenchmarkFile; lists: readonly BenchmarkList[]; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void;
}) {
  const { t } = useI18n();
  const [metric, setMetric] = useState<Metric>('speed');
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState<readonly string[]>([]);
  const table = useRef<HTMLDivElement>(null);
  const toggle = (id: string) => setOpen((now) => now.includes(id) ? now.filter((item) => item !== id) : [...now, id]);
  const show = (ids: readonly string[]) => {
    setOpen((now) => [...new Set([...now, ...ids])]);
    // The button says what is open now, so it takes the focus along.
    requestAnimationFrame(() => {
      const row = [...table.current?.querySelectorAll<HTMLElement>('[data-result]') ?? []].find((item) => item.dataset.result === ids[0]);
      row?.scrollIntoView({ block: 'center' });
      row?.querySelector('button')?.focus({ preventScroll: true });
    });
  };
  const entries = lists.flatMap((list) => list.entries);
  // Only what at least one of the models shown has a figure for.
  const offered = METRICS.filter((item) => entries.some((entry) => valueOf(entry, item) !== undefined && (item !== 'cost' || !entry.result.model.open)));
  const shown = offered.includes(metric) ? metric : offered[0] ?? 'speed';
  return (
    <div className="space-y-4">
      <div ref={table}>
        <ResultsTable file={file} lists={lists} machine={machine} metric={shown} active={active} onActive={setActive} open={open} onToggle={toggle} onSetUp={onSetUp} />
      </div>
      <section aria-labelledby="bench-chart" className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="bench-chart" className="font-medium text-sm">{t(`bench.chart.${shown}`)}</h2>
          {offered.length > 1 && <ViewSwitch label={t('bench.metric')} value={shown} onChange={setMetric} options={offered.map((value) => ({ value, label: t(`bench.metric.${value}`) }))} />}
        </div>
        <Chart entries={entries} metric={shown} active={active} open={open} onActive={setActive} onOpen={show} />
      </section>
    </div>
  );
}
