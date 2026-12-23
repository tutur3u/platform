import { useRef, useState } from 'react';
import type { BenchmarkFile } from '../../../benchmark/format';
import type { BenchmarkGroup } from '../../../benchmark/published';
import type { Machine } from '../../../local-ai/machine';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { Chart } from './chart';
import type { Metric } from './chart-layout';
import { ResultsTable } from './results-table';

/** The chart and the table under it. They point at each other: a model marked in one is marked in both. */
export function Comparison({ file, groups, machine, onSetUp }: {
  file: BenchmarkFile; groups: readonly BenchmarkGroup[]; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void;
}) {
  const { t } = useI18n();
  const [metric, setMetric] = useState<Metric>('cost');
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState<readonly string[]>([]);
  const table = useRef<HTMLDivElement>(null);
  const toggle = (id: string) => setOpen(open.includes(id) ? open.filter((item) => item !== id) : [...open, id]);
  const show = (id: string) => {
    if (!open.includes(id)) setOpen([...open, id]);
    // The button says what is open now, so it takes the focus along.
    requestAnimationFrame(() => {
      const row = [...table.current?.querySelectorAll<HTMLElement>('[data-result]') ?? []].find((item) => item.dataset.result === id);
      row?.scrollIntoView({ block: 'center' });
      row?.querySelector('button')?.focus({ preventScroll: true });
    });
  };
  return (
    <div className="space-y-4">
      <section aria-labelledby="bench-chart" className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="bench-chart" className="font-medium text-sm">{t(metric === 'cost' ? 'bench.chart.cost' : 'bench.chart.speed')}</h2>
          <ViewSwitch label={t('bench.metric')} value={metric} onChange={setMetric} options={[{ value: 'cost', label: t('bench.metric.cost') }, { value: 'speed', label: t('bench.metric.speed') }]} />
        </div>
        <Chart entries={groups.flatMap(({ entries }) => entries)} metric={metric} active={active} open={open} onActive={setActive} onOpen={show} />
      </section>
      <div ref={table}>
        <ResultsTable file={file} groups={groups} machine={machine} metric={metric} active={active} onActive={setActive} open={open} onToggle={toggle} onSetUp={onSetUp} />
      </div>
    </div>
  );
}
